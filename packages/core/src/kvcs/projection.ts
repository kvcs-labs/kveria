import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { SqliteRow } from "../storage/sqlite-adapter.ts";
import { KvcsLedgerGuardError } from "../storage/kvcs-ledger-guard.ts";
import type {
  DocLocatorRecord,
  DocLocatorStatus,
  DocMediaKind,
  SourceChunkRecord,
  VaultDatabase,
} from "../storage/vault-database.ts";
import type { AccentSeedId, VaultFileGroup } from "../vault/manifest.ts";
import type {
  KvcsCommitEnvelope,
  KvcsVaultLedger,
  ProjectedState,
} from "./ledger.ts";

/** Layer classification for projected semantic graph elements. */
export type ProjectionLayer = "L0" | "L1";

/** Node kind in a projected Vault semantic graph (never physical OS folders). */
export type ProjectionNodeKind = "document" | "entity";

/** Edge kind in a projected Vault semantic graph. */
export type ProjectionEdgeKind =
  "doc_link" | "citation" | "assertion" | "identity_link";

/** Honest Doyle Truth Maintenance System (TMS) state of a projected edge. */
export type ProjectionTmsStatus = "VALID" | "NEEDS_REVIEW" | "INVALIDATED";

/** Coverage tier describing how much semantic extraction exists in the Vault. */
export type ProjectionCoverageTier = "L0_ONLY" | "L1_PARTIAL" | "L1_COMPLETE";

/** Cache fulfillment outcome for a semantic projection query. */
export type ProjectionCacheStatus = "hit" | "miss" | "stale" | "bypassed";

/** Grounded K-5 provenance span attached to an L1 edge. */
export interface VaultProjectionEvidence {
  readonly docId: string | null;
  readonly blockId: string | null;
  readonly charStart: number | null;
  readonly charEnd: number | null;
  readonly quote: string | null;
  readonly quoteSha256: string | null;
}

/** Optional cluster hull metadata grouping documents without creating folder nodes. */
export interface VaultProjectionCluster {
  readonly clusterId: string;
  readonly kind: "folder" | "file_group";
  readonly label: string;
  readonly colorToken: AccentSeedId | null;
  readonly memberNodeIds: readonly string[];
}

/** Projected node representing either an L0 Vault document or an L1 KVCS entity. */
export interface VaultProjectionNode {
  readonly id: string;
  readonly layer: ProjectionLayer;
  readonly kind: ProjectionNodeKind;
  readonly label: string;
  readonly entityType: string | null;
  readonly docId: string | null;
  readonly canonicalPath: string | null;
  readonly mediaKind: DocMediaKind | null;
  readonly docStatus: DocLocatorStatus | null;
  readonly scopeId: string | null;
  readonly clusterId: string | null;
  readonly clusterIds: readonly string[];
  readonly commitId: string | null;
  readonly revealOrdinal: number | null;
  readonly degree: number;
  readonly hopDistance: number | null;
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Projected edge representing an L0 document link/citation or L1 KVCS assertion/identity link. */
export interface VaultProjectionEdge {
  readonly id: string;
  readonly layer: ProjectionLayer;
  readonly kind: ProjectionEdgeKind;
  readonly sourceId: string;
  readonly targetId: string;
  readonly predicate: string;
  readonly tmsStatus: ProjectionTmsStatus;
  readonly epistemicStatus: string | null;
  readonly scopeId: string | null;
  readonly commitId: string | null;
  readonly revealOrdinal: number | null;
  readonly docId: string | null;
  readonly evidence: VaultProjectionEvidence | null;
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Aggregate node, edge, and TMS status counts for a semantic projection. */
export interface VaultProjectionCounts {
  readonly totalNodes: number;
  readonly totalEdges: number;
  readonly returnedNodes: number;
  readonly returnedEdges: number;
  readonly l0DocumentNodes: number;
  readonly l0LinkEdges: number;
  readonly l1EntityNodes: number;
  readonly l1AssertionEdges: number;
  readonly validAssertions: number;
  readonly needsReviewAssertions: number;
  readonly invalidatedAssertions: number;
  readonly hiddenInvalidatedCount: number;
}

/** Structured layered L0+L1 semantic projection returned to Desktop, CLI, and MCP callers. */
export interface VaultSemanticProjection {
  readonly nodes: readonly VaultProjectionNode[];
  readonly edges: readonly VaultProjectionEdge[];
  readonly clusters: readonly VaultProjectionCluster[];
  readonly counts: VaultProjectionCounts;
  readonly headCommitSeq: number;
  readonly headCommitId: string | null;
  readonly asOfCommitSeq: number;
  readonly asOfCommitId: string | null;
  readonly asOfTimestamp: string | null;
  readonly stateHash: string;
  readonly truncated: boolean;
  readonly degraded: boolean;
  readonly l0Only: boolean;
  readonly coverage: ProjectionCoverageTier;
  readonly fromCache: boolean;
  readonly cacheStatus: ProjectionCacheStatus;
  readonly centerNodeId: string | null;
  readonly hops: number | null;
}

/** Metadata persisted in `kvcs_head_projection_meta` for the disposable `HEAD` cache. */
export interface HeadProjectionCacheMeta {
  readonly headCommitSeq: number;
  readonly headCommitId: string | null;
  readonly stateHash: string;
  readonly l0Digest: string;
  readonly coverage: ProjectionCoverageTier;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly rebuiltAt: string;
}

/** Result of checking whether the materialized SQLite `HEAD` cache matches live state. */
export interface HeadProjectionCacheValidation {
  readonly valid: boolean;
  readonly reason:
    "hit" | "cold" | "head_commit_mismatch" | "l0_digest_mismatch";
  readonly cachedHeadCommitSeq: number | null;
  readonly ledgerHeadCommitSeq: number;
  readonly cachedHeadCommitId: string | null;
  readonly ledgerHeadCommitId: string | null;
  readonly rebuiltAt: string | null;
}

/** Deterministic link extracted from a Vault Markdown document. */
export interface ExtractedDocumentLink {
  readonly syntax: "wikilink" | "markdown";
  readonly rawTarget: string;
  readonly label: string | null;
}

/** Options accepted by `rebuildHeadProjectionCache`. */
export interface RebuildHeadProjectionCacheOptions {
  readonly docTexts?: Readonly<Record<string, string>>;
  readonly fileGroups?: readonly VaultFileGroup[];
  readonly nowIso?: () => string;
}

/** Shared options accepted by `projectGlobalGraph` and `projectLocalSubgraph`. */
export interface ProjectSemanticGraphOptions {
  readonly ledger?: KvcsVaultLedger;
  readonly vaultDb?: VaultDatabase;
  readonly includeL1?: boolean;
  readonly includeInvalidated?: boolean;
  readonly includeNeedsReview?: boolean;
  readonly includeIdentityLinks?: boolean;
  readonly includeGroundingEdges?: boolean;
  readonly maxNodes?: number;
  readonly maxEdges?: number;
  readonly asOfCommitSeq?: number;
  readonly asOfTimestamp?: string;
  readonly rev?: string;
  readonly maxRevealOrdinal?: number | null;
  readonly maxCharEnd?: number | null;
  readonly scopeFilter?: string | null;
  readonly docTexts?: Readonly<Record<string, string>>;
  readonly fileGroups?: readonly VaultFileGroup[];
  readonly autoWarmCache?: boolean;
}

/** Options accepted by `projectLocalSubgraph`. */
export interface ProjectLocalSubgraphOptions extends ProjectSemanticGraphOptions {
  readonly hops?: number;
}

interface InternalDocSeed {
  readonly docId: string;
  readonly nodeId: string;
  readonly canonicalPath: string;
  readonly relativePath: string;
  readonly mediaKind: DocMediaKind | null;
  readonly docStatus: DocLocatorStatus | null;
  readonly sourceRefId: string | null;
  readonly scopeId: string | null;
  readonly commitId: string | null;
  readonly revealOrdinal: number | null;
}

interface InternalGraphPayload {
  readonly nodes: VaultProjectionNode[];
  readonly edges: VaultProjectionEdge[];
  readonly hiddenInvalidatedCount: number;
  readonly l0Only: boolean;
  readonly coverage: ProjectionCoverageTier;
  readonly stateHash: string;
}

interface ResolvedHorizon {
  readonly isHeadQuery: boolean;
  readonly headCommitSeq: number;
  readonly headCommitId: string | null;
  readonly asOfCommitSeq: number;
  readonly asOfCommitId: string | null;
  readonly asOfTimestamp: string | null;
  readonly asOfDate: string | null;
  readonly revArg: string | undefined;
  readonly hasCommitsAtTarget: boolean;
}

const DEFAULT_GLOBAL_MAX_NODES = 500;
const DEFAULT_GLOBAL_MAX_EDGES = 2000;
const DEFAULT_LOCAL_HOPS = 2;
const DEFAULT_LOCAL_MAX_NODES = 200;
const DEFAULT_LOCAL_MAX_EDGES = 1000;

const TERMINAL_EPISTEMIC_STATUSES = new Set([
  "CONTRADICTED",
  "RETRACTED",
  "SUPERSEDED",
  "INVALIDATED",
]);

const EXTERNAL_SCHEME_PREFIXES = [
  "http://",
  "https://",
  "mailto:",
  "tel:",
  "data:",
  "javascript:",
];

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function toDocNodeId(docId: string): string {
  return `doc:${docId}`;
}

function sha256HexNode(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function validatePositiveInt(
  value: number | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `${name} must be a positive integer; received ${String(value)}.`,
    );
  }
  return value;
}

function validateNonNegativeInt(
  value: number | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `${name} must be a non-negative integer; received ${String(value)}.`,
    );
  }
  return value;
}

function validateCalendarDate(dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  if (year === 0 || month < 1 || month > 12 || day < 1) {
    return null;
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDayByMonth = [
    31,
    isLeap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const maxDay = maxDayByMonth[month - 1] ?? 0;
  return day <= maxDay ? dateStr : null;
}

function normalizeAsOfInput(raw: string): {
  readonly asOfDate: string;
  readonly timestampMs: number | null;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(
      "asOfTimestamp must be a non-empty ISO-8601 date or timestamp.",
    );
  }
  const datePart = validateCalendarDate(trimmed.slice(0, 10));
  if (datePart === null) {
    throw new Error(
      `Invalid asOfTimestamp "${raw}"; expected ISO-8601 date (YYYY-MM-DD) or timestamp.`,
    );
  }
  if (trimmed.length === 10) {
    return { asOfDate: datePart, timestampMs: null };
  }
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    throw new Error(
      `Invalid asOfTimestamp "${raw}"; unable to parse ISO-8601 timestamp.`,
    );
  }
  return { asOfDate: datePart, timestampMs: parsedMs };
}

function stripMarkdownExtension(pathValue: string): string {
  const lower = pathValue.toLowerCase();
  if (lower.endsWith(".markdown")) {
    return pathValue.slice(0, -".markdown".length);
  }
  if (lower.endsWith(".md")) {
    return pathValue.slice(0, -".md".length);
  }
  return pathValue;
}

function normalizeRelativeVaultPath(rawPath: string): string {
  const forward = rawPath.replace(/\\/g, "/").trim().normalize("NFC");
  const normalized = posix.normalize(forward).replace(/^\/+/, "");
  return normalized === "." ? "" : normalized;
}

/**
 * Deterministically extracts Wiki-links (`[[target]]`, `[[target|alias]]`) and
 * local Markdown links (`[label](relative/path.md)`) in linear `O(N)` time
 * while ignoring fenced code blocks, inline code spans, external URLs, and
 * intra-document `#anchor` links.
 *
 * Complexity: Time `O(N)` in character length; Space `O(K)` in extracted links.
 *
 * @param text Raw Markdown document content.
 * @returns Ordered list of extracted local document link candidates.
 */
export function extractMarkdownAndWikiLinks(
  text: string,
): readonly ExtractedDocumentLink[] {
  const links: ExtractedDocumentLink[] = [];
  const lines = text.split(/\r?\n/);
  let activeFence: string | null = null;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (activeFence !== null) {
      if (trimmed.startsWith(activeFence)) {
        activeFence = null;
      }
      continue;
    }
    if (trimmed.startsWith("```")) {
      activeFence = "```";
      continue;
    }
    if (trimmed.startsWith("~~~")) {
      activeFence = "~~~";
      continue;
    }

    let i = 0;
    while (i < line.length) {
      const ch = line[i]!;

      // Skip inline backtick code spans.
      if (ch === "`") {
        let ticks = 1;
        while (i + ticks < line.length && line[i + ticks] === "`") {
          ticks += 1;
        }
        const closeToken = "`".repeat(ticks);
        const closeIdx = line.indexOf(closeToken, i + ticks);
        i = closeIdx === -1 ? line.length : closeIdx + ticks;
        continue;
      }

      // Wiki-link: [[target#heading|alias]]
      if (ch === "[" && line[i + 1] === "[") {
        const closeIdx = line.indexOf("]]", i + 2);
        if (closeIdx !== -1) {
          const inner = line.slice(i + 2, closeIdx);
          const pipeIdx = inner.indexOf("|");
          const targetPart = (
            pipeIdx === -1 ? inner : inner.slice(0, pipeIdx)
          ).trim();
          const aliasPart =
            pipeIdx === -1 ? null : inner.slice(pipeIdx + 1).trim();
          const hashIdx = targetPart.indexOf("#");
          const cleanTarget = (
            hashIdx === -1 ? targetPart : targetPart.slice(0, hashIdx)
          ).trim();
          if (cleanTarget.length > 0) {
            links.push({
              syntax: "wikilink",
              rawTarget: cleanTarget,
              label:
                aliasPart !== null && aliasPart.length > 0 ? aliasPart : null,
            });
          }
          i = closeIdx + 2;
          continue;
        }
      }

      // Markdown link: [label](target "title")
      if (ch === "[") {
        const closeBracket = line.indexOf("]", i + 1);
        if (
          closeBracket !== -1 &&
          line[closeBracket + 1] === "(" &&
          !line.slice(i + 1, closeBracket).includes("[")
        ) {
          const closeParen = line.indexOf(")", closeBracket + 2);
          if (closeParen !== -1) {
            const label = line.slice(i + 1, closeBracket).trim();
            let href = line.slice(closeBracket + 2, closeParen).trim();
            if (href.startsWith("<") && href.includes(">")) {
              href = href.slice(1, href.indexOf(">")).trim();
            } else {
              const spaceIdx = href.search(/\s/);
              if (spaceIdx !== -1) {
                href = href.slice(0, spaceIdx).trim();
              }
            }
            const hashIdx = href.indexOf("#");
            const withoutHash = hashIdx === -1 ? href : href.slice(0, hashIdx);
            const queryIdx = withoutHash.indexOf("?");
            const cleanTarget = (
              queryIdx === -1 ? withoutHash : withoutHash.slice(0, queryIdx)
            ).trim();
            const lower = cleanTarget.toLowerCase();
            const isExternal = EXTERNAL_SCHEME_PREFIXES.some((prefix) =>
              lower.startsWith(prefix),
            );
            if (cleanTarget.length > 0 && !isExternal) {
              links.push({
                syntax: "markdown",
                rawTarget: cleanTarget,
                label: label.length > 0 ? label : null,
              });
            }
            i = closeParen + 1;
            continue;
          }
        }
      }

      i += 1;
    }
  }

  return links;
}

function commitHasValidTimeBounds(commit: KvcsCommitEnvelope): boolean {
  for (const op of commit.ops) {
    const payload = op.payload;
    if (
      (typeof payload.effective_from === "string" &&
        payload.effective_from.length > 0) ||
      (typeof payload.effective_to === "string" &&
        payload.effective_to.length > 0)
    ) {
      return true;
    }
  }
  return false;
}

function resolveHorizon(
  ledger: KvcsVaultLedger | undefined,
  options: ProjectSemanticGraphOptions,
): ResolvedHorizon {
  const headCommitSeq = ledger?.getHeadCommitSeq() ?? 0;
  const headCommitId = ledger?.getHeadCommitId() ?? null;
  const commits = ledger?.listCommits() ?? [];

  if (options.asOfCommitSeq !== undefined) {
    if (!Number.isInteger(options.asOfCommitSeq) || options.asOfCommitSeq < 0) {
      throw new Error(
        `asOfCommitSeq must be a non-negative integer; received ${String(options.asOfCommitSeq)}.`,
      );
    }
  }

  const parsedAsOf =
    options.asOfTimestamp !== undefined
      ? normalizeAsOfInput(options.asOfTimestamp)
      : null;

  const isHeadQuery =
    options.asOfCommitSeq === undefined &&
    options.asOfTimestamp === undefined &&
    options.maxRevealOrdinal == null &&
    options.maxCharEnd == null &&
    options.scopeFilter == null &&
    (options.rev === undefined ||
      options.rev === "HEAD" ||
      options.rev === "refs/heads/main");

  if (isHeadQuery) {
    return {
      isHeadQuery: true,
      headCommitSeq,
      headCommitId,
      asOfCommitSeq: headCommitSeq,
      asOfCommitId: headCommitId,
      asOfTimestamp: null,
      asOfDate: null,
      revArg: options.rev,
      hasCommitsAtTarget: headCommitSeq > 0,
    };
  }

  let targetCommits = commits;
  if (options.asOfCommitSeq !== undefined) {
    targetCommits = targetCommits.filter(
      (commit) => commit.commitSeq <= options.asOfCommitSeq!,
    );
  }

  if (parsedAsOf !== null && options.asOfCommitSeq === undefined) {
    const cutoffIso =
      parsedAsOf.timestampMs !== null
        ? parsedAsOf.timestampMs
        : Date.parse(`${parsedAsOf.asOfDate}T23:59:59.999Z`);
    const commitsWithValidTime = targetCommits.some(commitHasValidTimeBounds);
    const commitsBeforeCutoff = targetCommits.filter((commit) => {
      const createdMs = Date.parse(commit.createdAt);
      return !Number.isNaN(createdMs) && createdMs <= cutoffIso;
    });

    if (
      commitsBeforeCutoff.length > 0 &&
      commitsBeforeCutoff.length < targetCommits.length
    ) {
      targetCommits = commitsBeforeCutoff;
    } else if (
      commitsBeforeCutoff.length === 0 &&
      targetCommits.length > 0 &&
      !commitsWithValidTime
    ) {
      targetCommits = [];
    }
  }

  const targetTail = targetCommits.at(-1);
  const asOfCommitSeq =
    options.rev !== undefined &&
    options.rev !== "HEAD" &&
    options.rev !== "refs/heads/main" &&
    options.asOfCommitSeq === undefined
      ? (commits.find((c) => c.commitId === options.rev)?.commitSeq ??
        targetTail?.commitSeq ??
        0)
      : (targetTail?.commitSeq ?? 0);

  const asOfCommitId =
    options.rev !== undefined &&
    options.rev !== "HEAD" &&
    options.rev !== "refs/heads/main" &&
    options.asOfCommitSeq === undefined
      ? options.rev
      : (targetTail?.commitId ?? null);

  const revArg =
    options.rev !== undefined &&
    options.rev !== "HEAD" &&
    options.rev !== "refs/heads/main"
      ? options.rev
      : (asOfCommitId ?? undefined);

  return {
    isHeadQuery: false,
    headCommitSeq,
    headCommitId,
    asOfCommitSeq,
    asOfCommitId,
    asOfTimestamp: options.asOfTimestamp ?? null,
    asOfDate: parsedAsOf?.asOfDate ?? null,
    revArg,
    hasCommitsAtTarget:
      targetCommits.length > 0 ||
      (options.rev !== undefined &&
        options.rev !== "HEAD" &&
        options.rev !== "refs/heads/main" &&
        headCommitSeq > 0),
  };
}

function collectTmsStatusSets(
  ledger: KvcsVaultLedger,
  projected: ProjectedState,
  horizon: ResolvedHorizon,
  options: ProjectSemanticGraphOptions,
): {
  readonly invalidatedIds: ReadonlySet<string>;
  readonly needsReviewIds: ReadonlySet<string>;
} {
  const invalidatedIds = new Set<string>();
  const needsReviewIds = new Set<string>();
  const premises: Array<readonly [kind: string, id: string]> = [];

  for (const [assertionId, assertion] of Object.entries(projected.assertions)) {
    const status =
      typeof assertion.epistemic_status === "string"
        ? assertion.epistemic_status.trim().toUpperCase()
        : "";
    if (TERMINAL_EPISTEMIC_STATUSES.has(status)) {
      invalidatedIds.add(assertionId);
      premises.push(["assertion", assertionId]);
    } else if (status === "NEEDS_REVIEW") {
      needsReviewIds.add(assertionId);
    }
  }

  for (const versionKey of Object.keys(projected.document_retractions)) {
    premises.push(["document_version", versionKey]);
  }
  for (const edge of projected.document_supersessions) {
    const fromKey = edge.from_version_key;
    if (typeof fromKey === "string" && fromKey.length > 0) {
      premises.push(["document_version", fromKey]);
    }
  }
  for (const ret of Object.values(projected.document_retractions)) {
    const docId = ret.doc_id;
    if (
      typeof docId === "string" &&
      docId.length > 0 &&
      !(docId in projected.documents)
    ) {
      premises.push(["document_version", docId]);
    }
  }
  for (const opId of Object.keys(projected.superseded_ops)) {
    premises.push(["commit_op", opId]);
  }
  for (const [scopeId, scopeRecord] of Object.entries(projected.scopes)) {
    if (scopeRecord.status === "refuted") {
      premises.push(["scope", scopeId]);
    }
  }

  for (const [premiseKind, premiseId] of premises) {
    const impact = ledger.tmsImpact({
      premiseKind,
      premiseId,
      rev: horizon.revArg,
      maxRevealOrdinal: options.maxRevealOrdinal ?? null,
      asOf: horizon.asOfDate,
      policy: "tiered",
    });
    for (const id of impact.invalidated_assertion_ids) {
      invalidatedIds.add(id);
      needsReviewIds.delete(id);
    }
    for (const id of impact.needs_review_assertion_ids) {
      if (!invalidatedIds.has(id)) {
        needsReviewIds.add(id);
      }
    }
  }

  return { invalidatedIds, needsReviewIds };
}

function buildClusterMetadataForDoc(
  canonicalPath: string,
  relativePath: string,
  fileGroups: readonly VaultFileGroup[],
  groupMetaMap: Map<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >,
): {
  readonly clusterId: string | null;
  readonly clusterIds: readonly string[];
} {
  const clusterIds: string[] = [];
  const normalizedCanonical = normalizeRelativeVaultPath(canonicalPath);
  const normalizedRelative = normalizeRelativeVaultPath(relativePath);

  for (const group of fileGroups) {
    const matchesGroup = group.memberPaths.some((memberPath) => {
      const normMember = normalizeRelativeVaultPath(memberPath);
      return (
        normMember === normalizedCanonical ||
        (normalizedRelative.length > 0 && normMember === normalizedRelative)
      );
    });
    if (matchesGroup) {
      const clusterId = `group:${group.id}`;
      clusterIds.push(clusterId);
      if (!groupMetaMap.has(clusterId)) {
        groupMetaMap.set(clusterId, {
          label:
            group.iconEmoji !== undefined
              ? `${group.iconEmoji} ${group.name}`
              : group.name,
          colorToken: group.colorToken,
          kind: "file_group",
        });
      }
    }
  }

  const dir = posix.dirname(normalizedCanonical);
  if (dir !== "." && dir !== "" && dir !== "/") {
    const folderClusterId = `folder:${dir}`;
    clusterIds.push(folderClusterId);
    if (!groupMetaMap.has(folderClusterId)) {
      groupMetaMap.set(folderClusterId, {
        label: dir,
        colorToken: null,
        kind: "folder",
      });
    }
  }

  return {
    clusterId: clusterIds[0] ?? null,
    clusterIds,
  };
}

function resolveDocLinkTarget(
  rawTarget: string,
  sourceCanonicalPath: string,
  docsByPath: ReadonlyMap<string, InternalDocSeed>,
  docsByPathNoExt: ReadonlyMap<string, InternalDocSeed>,
  docsByBasename: ReadonlyMap<string, readonly InternalDocSeed[]>,
  docsByBasenameNoExt: ReadonlyMap<string, readonly InternalDocSeed[]>,
  docsById: ReadonlyMap<string, InternalDocSeed>,
): InternalDocSeed | undefined {
  const directById = docsById.get(rawTarget);
  if (directById !== undefined) {
    return directById;
  }

  const sourceDir = posix.dirname(
    normalizeRelativeVaultPath(sourceCanonicalPath),
  );
  const rawForward = rawTarget.replace(/\\/g, "/").trim().normalize("NFC");
  const candidateRel =
    rawForward.startsWith("./") || rawForward.startsWith("../")
      ? normalizeRelativeVaultPath(
          sourceDir === "." ? rawForward : posix.join(sourceDir, rawForward),
        )
      : normalizeRelativeVaultPath(rawForward);

  const lowerCandidate = candidateRel.toLowerCase();
  const exactPath = docsByPath.get(lowerCandidate);
  if (exactPath !== undefined) {
    return exactPath;
  }

  const candidateNoExt = stripMarkdownExtension(lowerCandidate);
  const exactNoExt = docsByPathNoExt.get(candidateNoExt);
  if (exactNoExt !== undefined) {
    return exactNoExt;
  }

  // Try resolving relative to sourceDir even for non-dot-prefixed links.
  if (sourceDir !== "." && sourceDir !== "" && !rawForward.includes("/")) {
    const siblingPath = normalizeRelativeVaultPath(
      posix.join(sourceDir, rawForward),
    ).toLowerCase();
    const siblingMatch =
      docsByPath.get(siblingPath) ??
      docsByPathNoExt.get(stripMarkdownExtension(siblingPath));
    if (siblingMatch !== undefined) {
      return siblingMatch;
    }
  }

  const baseLower = posix.basename(lowerCandidate);
  const baseMatches = docsByBasename.get(baseLower);
  if (baseMatches !== undefined && baseMatches.length > 0) {
    return baseMatches[0];
  }

  const baseNoExtMatches = docsByBasenameNoExt.get(
    stripMarkdownExtension(baseLower),
  );
  if (baseNoExtMatches !== undefined && baseNoExtMatches.length > 0) {
    return baseNoExtMatches[0];
  }

  return undefined;
}

function extractEvidence(raw: unknown): VaultProjectionEvidence | null {
  if (raw === null || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const docId = typeof obj.doc_id === "string" ? obj.doc_id : null;
  const blockId = typeof obj.block_id === "string" ? obj.block_id : null;
  const charStart =
    typeof obj.char_start === "number" && Number.isFinite(obj.char_start)
      ? obj.char_start
      : null;
  const charEnd =
    typeof obj.char_end === "number" && Number.isFinite(obj.char_end)
      ? obj.char_end
      : null;
  const quote = typeof obj.quote === "string" ? obj.quote : null;
  const quoteSha256 =
    typeof obj.quote_sha256 === "string" ? obj.quote_sha256 : null;
  if (
    docId === null &&
    blockId === null &&
    charStart === null &&
    charEnd === null &&
    quote === null &&
    quoteSha256 === null
  ) {
    return null;
  }
  return {
    docId,
    blockId,
    charStart,
    charEnd,
    quote,
    quoteSha256,
  };
}

function buildEntityLabelMap(projected: ProjectedState): {
  readonly labelByEntityId: ReadonlyMap<string, string>;
  readonly docIdsByEntityId: Map<string, Set<string>>;
} {
  const labelByEntityId = new Map<string, string>();
  const docIdsByEntityId = new Map<string, Set<string>>();

  const recordEntityDoc = (entityId: string, docId: unknown): void => {
    if (typeof docId !== "string" || docId.trim().length === 0) {
      return;
    }
    let set = docIdsByEntityId.get(entityId);
    if (set === undefined) {
      set = new Set<string>();
      docIdsByEntityId.set(entityId, set);
    }
    set.add(docId);
  };

  const namesById = new Map<string, Record<string, unknown>>();
  for (const [nameId, record] of Object.entries(projected.entity_names)) {
    namesById.set(nameId, record);
    const entityId =
      typeof record.entity_id === "string" ? record.entity_id : "";
    const ev = record.evidence as Record<string, unknown> | undefined;
    if (entityId.length > 0) {
      recordEntityDoc(entityId, ev?.doc_id);
    }
  }

  for (const [entityId, entity] of Object.entries(projected.entities)) {
    const canonicalNameId = entity.canonical_name_id;
    if (typeof canonicalNameId === "string") {
      const nameRec = namesById.get(canonicalNameId);
      const text = nameRec?.display_text;
      if (typeof text === "string" && text.trim().length > 0) {
        labelByEntityId.set(entityId, text.trim());
      }
    }
  }

  const sortedNames = Object.values(projected.entity_names).sort((a, b) => {
    const kindA =
      a.name_kind === "canonical" || a.name_kind === "primary" ? 0 : 1;
    const kindB =
      b.name_kind === "canonical" || b.name_kind === "primary" ? 0 : 1;
    if (kindA !== kindB) {
      return kindA - kindB;
    }
    const revA = typeof a.first_reveal === "number" ? a.first_reveal : 0;
    const revB = typeof b.first_reveal === "number" ? b.first_reveal : 0;
    if (revA !== revB) {
      return revA - revB;
    }
    const nameIdA = typeof a.name_id === "string" ? a.name_id : "";
    const nameIdB = typeof b.name_id === "string" ? b.name_id : "";
    return compareStrings(nameIdA, nameIdB);
  });

  for (const record of sortedNames) {
    const entityId =
      typeof record.entity_id === "string" ? record.entity_id : "";
    const displayText =
      typeof record.display_text === "string" ? record.display_text.trim() : "";
    if (
      entityId.length > 0 &&
      displayText.length > 0 &&
      !labelByEntityId.has(entityId)
    ) {
      labelByEntityId.set(entityId, displayText);
    }
  }

  for (const binding of Object.values(projected.mention_bindings)) {
    const mentionId =
      typeof binding.mention_id === "string" ? binding.mention_id : "";
    const entityId =
      typeof binding.entity_id === "string" ? binding.entity_id : "";
    if (mentionId.length === 0 || entityId.length === 0) {
      continue;
    }
    const mention = projected.mentions[mentionId];
    const sourceSpan = mention?.source_span as
      Record<string, unknown> | undefined;
    recordEntityDoc(entityId, sourceSpan?.doc_id);
  }

  for (const assertion of Object.values(projected.assertions)) {
    const ev = assertion.evidence as Record<string, unknown> | undefined;
    const subjectId =
      typeof assertion.subject_id === "string" ? assertion.subject_id : "";
    const objectRef =
      typeof assertion.object_ref === "string" ? assertion.object_ref : "";
    if (subjectId.length > 0) {
      recordEntityDoc(subjectId, ev?.doc_id);
    }
    if (objectRef.length > 0) {
      recordEntityDoc(objectRef, ev?.doc_id);
    }
  }

  return { labelByEntityId, docIdsByEntityId };
}

function buildFullGraphFromSources(
  ledger: KvcsVaultLedger | undefined,
  vaultDb: VaultDatabase | undefined,
  horizon: ResolvedHorizon,
  options: ProjectSemanticGraphOptions,
  forceIncludeAllL1ForCache: boolean,
): {
  readonly payload: InternalGraphPayload;
  readonly clusterMetaById: ReadonlyMap<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >;
} {
  const includeL1 = forceIncludeAllL1ForCache || options.includeL1 !== false;
  const includeInvalidated =
    forceIncludeAllL1ForCache || options.includeInvalidated === true;
  const includeNeedsReview =
    forceIncludeAllL1ForCache || options.includeNeedsReview !== false;
  const includeIdentityLinks =
    forceIncludeAllL1ForCache || options.includeIdentityLinks !== false;
  const includeGroundingEdges =
    !forceIncludeAllL1ForCache && options.includeGroundingEdges === true;

  let projected: ProjectedState | null = null;
  if (ledger !== undefined && horizon.hasCommitsAtTarget) {
    projected = ledger.project({
      rev: horizon.revArg,
      maxRevealOrdinal: options.maxRevealOrdinal ?? null,
      maxCharEnd: options.maxCharEnd ?? null,
      asOf: horizon.asOfDate,
      scopeFilter: options.scopeFilter ?? null,
    });
  }

  const allLocators = vaultDb !== undefined ? vaultDb.listAllLocators() : [];
  const locatorByDocId = new Map<string, DocLocatorRecord>();
  for (const loc of allLocators) {
    locatorByDocId.set(loc.docId, loc);
  }

  const allChunks = vaultDb !== undefined ? vaultDb.listAllSourceChunks() : [];
  const chunksByDocId = new Map<string, SourceChunkRecord[]>();
  const minChunkCommitByDocId = new Map<string, number>();
  for (const chunk of allChunks) {
    let list = chunksByDocId.get(chunk.docId);
    if (list === undefined) {
      list = [];
      chunksByDocId.set(chunk.docId, list);
    }
    list.push(chunk);
    const prevMin = minChunkCommitByDocId.get(chunk.docId);
    if (prevMin === undefined || chunk.commitSeq < prevMin) {
      minChunkCommitByDocId.set(chunk.docId, chunk.commitSeq);
    }
  }

  const docSeeds = new Map<string, InternalDocSeed>();
  const kvcsDocumentIds = new Set<string>();
  const kvcsRetractedOnlyDocIds = new Set<string>();

  if (projected !== null) {
    for (const docId of Object.keys(projected.documents)) {
      kvcsDocumentIds.add(docId);
    }
    for (const ret of Object.values(projected.document_retractions)) {
      const docId = typeof ret.doc_id === "string" ? ret.doc_id : "";
      if (docId.length > 0 && !kvcsDocumentIds.has(docId)) {
        kvcsRetractedOnlyDocIds.add(docId);
      }
    }
  }

  for (const loc of allLocators) {
    if (horizon.isHeadQuery) {
      if (
        loc.status === "retracted" ||
        kvcsRetractedOnlyDocIds.has(loc.docId)
      ) {
        continue;
      }
    } else {
      const trackedInKvcs =
        projected !== null &&
        (loc.docId in projected.document_versions ||
          kvcsRetractedOnlyDocIds.has(loc.docId));
      if (trackedInKvcs) {
        if (!kvcsDocumentIds.has(loc.docId)) {
          continue;
        }
      } else {
        if (loc.status === "retracted") {
          continue;
        }
        const minCommitSeq = minChunkCommitByDocId.get(loc.docId) ?? 0;
        if (minCommitSeq > horizon.asOfCommitSeq) {
          continue;
        }
      }
    }

    const kvcsDoc = projected?.documents[loc.docId];
    docSeeds.set(loc.docId, {
      docId: loc.docId,
      nodeId: toDocNodeId(loc.docId),
      canonicalPath: loc.canonicalPath,
      relativePath: loc.relativePath,
      mediaKind: loc.mediaKind,
      docStatus: loc.status,
      sourceRefId: loc.sourceRefId,
      scopeId: typeof kvcsDoc?.scope_id === "string" ? kvcsDoc.scope_id : null,
      commitId:
        typeof kvcsDoc?.introduced_commit_id === "string"
          ? kvcsDoc.introduced_commit_id
          : null,
      revealOrdinal:
        typeof kvcsDoc?.reveal_ordinal === "number"
          ? kvcsDoc.reveal_ordinal
          : null,
    });
  }

  if (projected !== null) {
    for (const [docId, docRec] of Object.entries(projected.documents)) {
      if (docSeeds.has(docId)) {
        continue;
      }
      const meta =
        (docRec.metadata as Record<string, unknown> | undefined) ?? {};
      const fallbackPath =
        typeof meta.canonical_path === "string" &&
        meta.canonical_path.length > 0
          ? meta.canonical_path
          : typeof meta.path === "string" && meta.path.length > 0
            ? meta.path
            : `${docId}.md`;
      docSeeds.set(docId, {
        docId,
        nodeId: toDocNodeId(docId),
        canonicalPath: fallbackPath,
        relativePath: fallbackPath,
        mediaKind: "text",
        docStatus: "active",
        sourceRefId:
          typeof meta.source_ref_id === "string" ? meta.source_ref_id : null,
        scopeId: typeof docRec.scope_id === "string" ? docRec.scope_id : null,
        commitId:
          typeof docRec.introduced_commit_id === "string"
            ? docRec.introduced_commit_id
            : null,
        revealOrdinal:
          typeof docRec.reveal_ordinal === "number"
            ? docRec.reveal_ordinal
            : null,
      });
    }
  }

  const fileGroups = options.fileGroups ?? [];
  const clusterMetaById = new Map<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >();

  const nodesById = new Map<string, VaultProjectionNode>();
  const docsByPath = new Map<string, InternalDocSeed>();
  const docsByPathNoExt = new Map<string, InternalDocSeed>();
  const docsByBasename = new Map<string, InternalDocSeed[]>();
  const docsByBasenameNoExt = new Map<string, InternalDocSeed[]>();

  const sortedDocSeeds = [...docSeeds.values()].sort(
    (a, b) =>
      compareStrings(a.canonicalPath, b.canonicalPath) ||
      compareStrings(a.docId, b.docId),
  );

  for (const seed of sortedDocSeeds) {
    const { clusterId, clusterIds } = buildClusterMetadataForDoc(
      seed.canonicalPath,
      seed.relativePath,
      fileGroups,
      clusterMetaById,
    );
    const label = posix.basename(
      normalizeRelativeVaultPath(seed.canonicalPath) || seed.docId,
    );
    nodesById.set(seed.nodeId, {
      id: seed.nodeId,
      layer: "L0",
      kind: "document",
      label,
      entityType: null,
      docId: seed.docId,
      canonicalPath: seed.canonicalPath,
      mediaKind: seed.mediaKind,
      docStatus: seed.docStatus,
      scopeId: seed.scopeId,
      clusterId,
      clusterIds,
      commitId: seed.commitId,
      revealOrdinal: seed.revealOrdinal,
      degree: 0,
      hopDistance: null,
      metadata: {
        sourceRefId: seed.sourceRefId,
      },
    });

    const normPath = normalizeRelativeVaultPath(
      seed.canonicalPath,
    ).toLowerCase();
    docsByPath.set(normPath, seed);
    docsByPathNoExt.set(stripMarkdownExtension(normPath), seed);

    const base = posix.basename(normPath);
    const baseList = docsByBasename.get(base) ?? [];
    baseList.push(seed);
    docsByBasename.set(base, baseList);

    const baseNoExt = stripMarkdownExtension(base);
    const baseNoExtList = docsByBasenameNoExt.get(baseNoExt) ?? [];
    baseNoExtList.push(seed);
    docsByBasenameNoExt.set(baseNoExt, baseNoExtList);
  }

  // L0 deterministic doc_link edges from docTexts or source_chunks.
  const edgesById = new Map<string, VaultProjectionEdge>();
  for (const seed of sortedDocSeeds) {
    const overrideText = options.docTexts?.[seed.docId];
    const docChunks = chunksByDocId.get(seed.docId);
    const text =
      overrideText ??
      (docChunks !== undefined && docChunks.length > 0
        ? docChunks.map((c) => c.content).join("\n")
        : "");
    if (text.length === 0) {
      continue;
    }
    const extracted = extractMarkdownAndWikiLinks(text);
    for (const link of extracted) {
      const target = resolveDocLinkTarget(
        link.rawTarget,
        seed.canonicalPath,
        docsByPath,
        docsByPathNoExt,
        docsByBasename,
        docsByBasenameNoExt,
        docSeeds,
      );
      if (target === undefined || target.docId === seed.docId) {
        continue;
      }
      const edgeId = `l0:doc_link:${seed.docId}->${target.docId}`;
      if (!edgesById.has(edgeId)) {
        edgesById.set(edgeId, {
          id: edgeId,
          layer: "L0",
          kind: "doc_link",
          sourceId: seed.nodeId,
          targetId: target.nodeId,
          predicate: "links_to",
          tmsStatus: "VALID",
          epistemicStatus: null,
          scopeId: seed.scopeId,
          commitId: null,
          revealOrdinal: null,
          docId: seed.docId,
          evidence: null,
          metadata: {
            syntax: link.syntax,
            rawTarget: link.rawTarget,
            label: link.label,
          },
        });
      }
    }
  }

  // Evaluate coverage from full KVCS projected state regardless of includeL1 toggle.
  const totalDeclaredEntities =
    projected !== null ? Object.keys(projected.entities).length : 0;
  const totalDeclaredAssertions =
    projected !== null ? Object.keys(projected.assertions).length : 0;
  const l0Only = totalDeclaredEntities === 0 && totalDeclaredAssertions === 0;

  let hiddenInvalidatedCount = 0;
  const coveredDocIds = new Set<string>();

  if (projected !== null) {
    const { labelByEntityId, docIdsByEntityId } =
      buildEntityLabelMap(projected);

    for (const [entityId, docSet] of docIdsByEntityId) {
      if (entityId.length > 0) {
        for (const did of docSet) {
          coveredDocIds.add(did);
        }
      }
    }
    for (const assertion of Object.values(projected.assertions)) {
      const ev = extractEvidence(assertion.evidence);
      if (ev?.docId !== null && ev?.docId !== undefined) {
        coveredDocIds.add(ev.docId);
      }
    }

    if (includeL1) {
      const tmsSets =
        ledger !== undefined
          ? collectTmsStatusSets(ledger, projected, horizon, options)
          : {
              invalidatedIds: new Set<string>(),
              needsReviewIds: new Set<string>(),
            };

      const declaredEntityIds = new Set<string>(
        Object.keys(projected.entities),
      );
      const referencedEntityIds = new Set<string>();

      for (const [entityId, entity] of Object.entries(projected.entities)) {
        const docIds = [...(docIdsByEntityId.get(entityId) ?? [])].sort(
          compareStrings,
        );
        const primaryDocId = docIds[0] ?? null;
        nodesById.set(entityId, {
          id: entityId,
          layer: "L1",
          kind: "entity",
          label: labelByEntityId.get(entityId) ?? entityId,
          entityType:
            typeof entity.entity_type === "string"
              ? entity.entity_type
              : "entity",
          docId: primaryDocId,
          canonicalPath:
            primaryDocId !== null
              ? (locatorByDocId.get(primaryDocId)?.canonicalPath ?? null)
              : null,
          mediaKind: null,
          docStatus: null,
          scopeId: typeof entity.scope_id === "string" ? entity.scope_id : null,
          clusterId:
            typeof entity.scope_id === "string"
              ? `scope:${entity.scope_id}`
              : null,
          clusterIds:
            typeof entity.scope_id === "string"
              ? [`scope:${entity.scope_id}`]
              : [],
          commitId:
            typeof entity.introduced_commit_id === "string"
              ? entity.introduced_commit_id
              : null,
          revealOrdinal:
            typeof entity.first_reveal === "number"
              ? entity.first_reveal
              : null,
          degree: 0,
          hopDistance: null,
          metadata: {
            docIds,
            demotedDescriptor: Boolean(entity.demoted_descriptor),
          },
        });
      }

      const ensureEntityNode = (rawId: string): string => {
        if (nodesById.has(rawId)) {
          return rawId;
        }
        if (!declaredEntityIds.has(rawId) && docSeeds.has(rawId)) {
          return toDocNodeId(rawId);
        }
        const docIds = [...(docIdsByEntityId.get(rawId) ?? [])].sort(
          compareStrings,
        );
        const primaryDocId = docIds[0] ?? null;
        nodesById.set(rawId, {
          id: rawId,
          layer: "L1",
          kind: "entity",
          label: labelByEntityId.get(rawId) ?? rawId,
          entityType: "entity",
          docId: primaryDocId,
          canonicalPath:
            primaryDocId !== null
              ? (locatorByDocId.get(primaryDocId)?.canonicalPath ?? null)
              : null,
          mediaKind: null,
          docStatus: null,
          scopeId: null,
          clusterId: null,
          clusterIds: [],
          commitId: null,
          revealOrdinal: null,
          degree: 0,
          hopDistance: null,
          metadata: {
            docIds,
            inferredFromAssertion: true,
          },
        });
        return rawId;
      };

      for (const [assertionId, assertion] of Object.entries(
        projected.assertions,
      )) {
        const subjectId =
          typeof assertion.subject_id === "string" ? assertion.subject_id : "";
        const objectRef =
          typeof assertion.object_ref === "string" ? assertion.object_ref : "";
        const predicate =
          typeof assertion.predicate === "string" ? assertion.predicate : "";
        if (subjectId.length === 0 || objectRef.length === 0) {
          continue;
        }

        const epistemicStatus =
          typeof assertion.epistemic_status === "string"
            ? assertion.epistemic_status
            : "OBSERVED";
        const upperEpistemic = epistemicStatus.trim().toUpperCase();

        let tmsStatus: ProjectionTmsStatus = "VALID";
        if (
          tmsSets.invalidatedIds.has(assertionId) ||
          TERMINAL_EPISTEMIC_STATUSES.has(upperEpistemic)
        ) {
          tmsStatus = "INVALIDATED";
        } else if (
          tmsSets.needsReviewIds.has(assertionId) ||
          upperEpistemic === "NEEDS_REVIEW"
        ) {
          tmsStatus = "NEEDS_REVIEW";
        }

        if (tmsStatus === "INVALIDATED" && !includeInvalidated) {
          hiddenInvalidatedCount += 1;
          continue;
        }
        if (tmsStatus === "NEEDS_REVIEW" && !includeNeedsReview) {
          continue;
        }

        const sourceNodeId = ensureEntityNode(subjectId);
        const targetNodeId = ensureEntityNode(objectRef);
        referencedEntityIds.add(sourceNodeId);
        referencedEntityIds.add(targetNodeId);

        const evidence = extractEvidence(assertion.evidence);
        const edgeId = `l1:assertion:${assertionId}`;
        edgesById.set(edgeId, {
          id: edgeId,
          layer: "L1",
          kind: "assertion",
          sourceId: sourceNodeId,
          targetId: targetNodeId,
          predicate,
          tmsStatus,
          epistemicStatus,
          scopeId:
            typeof assertion.scope_id === "string" ? assertion.scope_id : null,
          commitId:
            typeof assertion.commit_id === "string"
              ? assertion.commit_id
              : null,
          revealOrdinal:
            typeof assertion.reveal_ordinal === "number"
              ? assertion.reveal_ordinal
              : null,
          docId: evidence?.docId ?? null,
          evidence,
          metadata: {
            assertionId,
            effectiveFrom:
              typeof assertion.effective_from === "string"
                ? assertion.effective_from
                : null,
            effectiveTo:
              typeof assertion.effective_to === "string"
                ? assertion.effective_to
                : null,
            evidenceKind:
              typeof assertion.evidence_kind === "string"
                ? assertion.evidence_kind
                : null,
          },
        });
      }

      if (includeIdentityLinks) {
        for (const [linkId, link] of Object.entries(projected.identity_links)) {
          const leftId = typeof link.left_id === "string" ? link.left_id : "";
          const rightId =
            typeof link.right_id === "string" ? link.right_id : "";
          const relation =
            typeof link.relation === "string" ? link.relation : "SAME_AS";
          if (leftId.length === 0 || rightId.length === 0) {
            continue;
          }
          const epistemicStatus =
            typeof link.epistemic_status === "string"
              ? link.epistemic_status
              : "OBSERVED";
          const superseded =
            typeof link.superseded_by === "string" &&
            link.superseded_by.length > 0;
          const tmsStatus: ProjectionTmsStatus =
            superseded ||
            TERMINAL_EPISTEMIC_STATUSES.has(epistemicStatus.toUpperCase())
              ? "INVALIDATED"
              : "VALID";

          if (tmsStatus === "INVALIDATED" && !includeInvalidated) {
            hiddenInvalidatedCount += 1;
            continue;
          }

          const sourceNodeId = ensureEntityNode(leftId);
          const targetNodeId = ensureEntityNode(rightId);
          referencedEntityIds.add(sourceNodeId);
          referencedEntityIds.add(targetNodeId);

          const edgeId = `l1:identity:${linkId}`;
          edgesById.set(edgeId, {
            id: edgeId,
            layer: "L1",
            kind: "identity_link",
            sourceId: sourceNodeId,
            targetId: targetNodeId,
            predicate: relation,
            tmsStatus,
            epistemicStatus,
            scopeId: typeof link.scope_id === "string" ? link.scope_id : null,
            commitId:
              typeof link.commit_id === "string" ? link.commit_id : null,
            revealOrdinal:
              typeof link.reveal_ordinal === "number"
                ? link.reveal_ordinal
                : null,
            docId: null,
            evidence: null,
            metadata: {
              linkId,
              supersededBy:
                typeof link.superseded_by === "string"
                  ? link.superseded_by
                  : null,
            },
          });
        }
      }

      if (includeGroundingEdges) {
        for (const node of nodesById.values()) {
          if (node.layer !== "L1") {
            continue;
          }
          const docIds = Array.isArray(node.metadata.docIds)
            ? (node.metadata.docIds as readonly string[])
            : [];
          for (const did of docIds) {
            const docNodeId = toDocNodeId(did);
            if (!nodesById.has(docNodeId)) {
              continue;
            }
            const edgeId = `l1:citation:${node.id}->${docNodeId}`;
            if (!edgesById.has(edgeId)) {
              edgesById.set(edgeId, {
                id: edgeId,
                layer: "L1",
                kind: "citation",
                sourceId: node.id,
                targetId: docNodeId,
                predicate: "grounded_in",
                tmsStatus: "VALID",
                epistemicStatus: null,
                scopeId: node.scopeId,
                commitId: node.commitId,
                revealOrdinal: node.revealOrdinal,
                docId: did,
                evidence: null,
                metadata: {},
              });
            }
          }
        }
      }

      // Remove synthetic entity placeholders that have no kept incident edges.
      for (const [nodeId, node] of [...nodesById.entries()]) {
        if (
          node.layer === "L1" &&
          !declaredEntityIds.has(nodeId) &&
          !referencedEntityIds.has(nodeId)
        ) {
          nodesById.delete(nodeId);
        }
      }
    }
  }

  let coverage: ProjectionCoverageTier = "L0_ONLY";
  if (!l0Only) {
    const allDocsCovered =
      sortedDocSeeds.length === 0 ||
      sortedDocSeeds.every((seed) => coveredDocIds.has(seed.docId));
    coverage = allDocsCovered ? "L1_COMPLETE" : "L1_PARTIAL";
  }

  const stateHash =
    projected?.state_hash ??
    sha256HexNode(`empty-kvcs-state:${String(horizon.asOfCommitSeq)}`);

  return {
    payload: {
      nodes: [...nodesById.values()],
      edges: [...edgesById.values()],
      hiddenInvalidatedCount,
      l0Only,
      coverage,
      stateHash,
    },
    clusterMetaById,
  };
}

function buildClustersForNodes(
  nodes: readonly VaultProjectionNode[],
  clusterMetaById: ReadonlyMap<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >,
): readonly VaultProjectionCluster[] {
  const membersByCluster = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.kind !== "document") {
      continue;
    }
    for (const clusterId of node.clusterIds) {
      let members = membersByCluster.get(clusterId);
      if (members === undefined) {
        members = [];
        membersByCluster.set(clusterId, members);
      }
      members.push(node.id);
    }
  }

  const clusters: VaultProjectionCluster[] = [];
  for (const [clusterId, memberNodeIds] of [...membersByCluster.entries()].sort(
    ([a], [b]) => compareStrings(a, b),
  )) {
    const meta = clusterMetaById.get(clusterId);
    const isGroup = clusterId.startsWith("group:");
    const defaultLabel = isGroup
      ? clusterId.slice("group:".length)
      : clusterId.startsWith("folder:")
        ? clusterId.slice("folder:".length)
        : clusterId;
    clusters.push({
      clusterId,
      kind: meta?.kind ?? (isGroup ? "file_group" : "folder"),
      label: meta?.label ?? defaultLabel,
      colorToken: meta?.colorToken ?? null,
      memberNodeIds: [...memberNodeIds].sort(compareStrings),
    });
  }
  return clusters;
}

function computeDegrees(
  nodes: readonly VaultProjectionNode[],
  edges: readonly VaultProjectionEdge[],
): VaultProjectionNode[] {
  const degreeMap = new Map<string, number>();
  for (const edge of edges) {
    degreeMap.set(edge.sourceId, (degreeMap.get(edge.sourceId) ?? 0) + 1);
    if (edge.targetId !== edge.sourceId) {
      degreeMap.set(edge.targetId, (degreeMap.get(edge.targetId) ?? 0) + 1);
    }
  }
  return nodes.map((node) => ({
    ...node,
    degree: degreeMap.get(node.id) ?? 0,
  }));
}

function compareEdgesForPriority(
  a: VaultProjectionEdge,
  b: VaultProjectionEdge,
  degreeMap: ReadonlyMap<string, number>,
): number {
  const statusRank = (status: ProjectionTmsStatus): number => {
    switch (status) {
      case "VALID":
        return 0;
      case "NEEDS_REVIEW":
        return 1;
      case "INVALIDATED":
        return 2;
    }
  };
  const rankDiff = statusRank(a.tmsStatus) - statusRank(b.tmsStatus);
  if (rankDiff !== 0) {
    return rankDiff;
  }
  const degA =
    (degreeMap.get(a.sourceId) ?? 0) + (degreeMap.get(a.targetId) ?? 0);
  const degB =
    (degreeMap.get(b.sourceId) ?? 0) + (degreeMap.get(b.targetId) ?? 0);
  if (degA !== degB) {
    return degB - degA;
  }
  return compareStrings(a.id, b.id);
}

function finalizeProjection(
  rawNodes: readonly VaultProjectionNode[],
  rawEdges: readonly VaultProjectionEdge[],
  hiddenInvalidatedCount: number,
  l0Only: boolean,
  coverage: ProjectionCoverageTier,
  stateHash: string,
  horizon: ResolvedHorizon,
  fromCache: boolean,
  cacheStatus: ProjectionCacheStatus,
  truncated: boolean,
  centerNodeId: string | null,
  hops: number | null,
  clusterMetaById: ReadonlyMap<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >,
  totalNodesBeforeLimit: number,
  totalEdgesBeforeLimit: number,
): VaultSemanticProjection {
  const nodes = computeDegrees(rawNodes, rawEdges);
  const edges = [...rawEdges].sort((a, b) => compareStrings(a.id, b.id));
  const clusters = buildClustersForNodes(nodes, clusterMetaById);

  let l0DocumentNodes = 0;
  let l1EntityNodes = 0;
  for (const node of nodes) {
    if (node.layer === "L0" && node.kind === "document") {
      l0DocumentNodes += 1;
    } else if (node.layer === "L1" && node.kind === "entity") {
      l1EntityNodes += 1;
    }
  }

  let l0LinkEdges = 0;
  let l1AssertionEdges = 0;
  let validAssertions = 0;
  let needsReviewAssertions = 0;
  let invalidatedAssertions = 0;

  for (const edge of edges) {
    if (edge.layer === "L0") {
      l0LinkEdges += 1;
    } else {
      if (edge.kind === "assertion") {
        l1AssertionEdges += 1;
      }
      if (edge.tmsStatus === "VALID") {
        validAssertions += 1;
      } else if (edge.tmsStatus === "NEEDS_REVIEW") {
        needsReviewAssertions += 1;
      } else {
        invalidatedAssertions += 1;
      }
    }
  }

  return {
    nodes,
    edges,
    clusters,
    counts: {
      totalNodes: totalNodesBeforeLimit,
      totalEdges: totalEdgesBeforeLimit,
      returnedNodes: nodes.length,
      returnedEdges: edges.length,
      l0DocumentNodes,
      l0LinkEdges,
      l1EntityNodes,
      l1AssertionEdges,
      validAssertions,
      needsReviewAssertions,
      invalidatedAssertions,
      hiddenInvalidatedCount,
    },
    headCommitSeq: horizon.headCommitSeq,
    headCommitId: horizon.headCommitId,
    asOfCommitSeq: horizon.asOfCommitSeq,
    asOfCommitId: horizon.asOfCommitId,
    asOfTimestamp: horizon.asOfTimestamp,
    stateHash,
    truncated,
    degraded: l0Only,
    l0Only,
    coverage,
    fromCache,
    cacheStatus,
    centerNodeId,
    hops,
  };
}

function applyGlobalTopDegreeBounding(
  payload: InternalGraphPayload,
  maxNodes: number,
  maxEdges: number,
): {
  readonly nodes: VaultProjectionNode[];
  readonly edges: VaultProjectionEdge[];
  readonly truncated: boolean;
  readonly totalNodes: number;
  readonly totalEdges: number;
} {
  const nodesWithDegrees = computeDegrees(payload.nodes, payload.edges);
  const totalNodes = nodesWithDegrees.length;
  const totalEdges = payload.edges.length;

  nodesWithDegrees.sort((a, b) => {
    if (a.degree !== b.degree) {
      return b.degree - a.degree;
    }
    return compareStrings(a.id, b.id);
  });

  let truncated = false;
  let keptNodes = nodesWithDegrees;
  if (nodesWithDegrees.length > maxNodes) {
    keptNodes = nodesWithDegrees.slice(0, maxNodes);
    truncated = true;
  }

  const keptNodeIds = new Set(keptNodes.map((node) => node.id));
  let keptEdges = payload.edges.filter(
    (edge) => keptNodeIds.has(edge.sourceId) && keptNodeIds.has(edge.targetId),
  );

  if (keptEdges.length > maxEdges) {
    const degreeMap = new Map(keptNodes.map((n) => [n.id, n.degree]));
    keptEdges = [...keptEdges]
      .sort((a, b) => compareEdgesForPriority(a, b, degreeMap))
      .slice(0, maxEdges);
    truncated = true;
  }

  return {
    nodes: keptNodes,
    edges: keptEdges,
    truncated,
    totalNodes,
    totalEdges,
  };
}

function runLocalBfsSubgraph(
  payload: InternalGraphPayload,
  centerNodeId: string,
  hops: number,
  maxNodes: number,
  maxEdges: number,
): {
  readonly resolvedCenterId: string;
  readonly nodes: VaultProjectionNode[];
  readonly edges: VaultProjectionEdge[];
  readonly truncated: boolean;
  readonly totalNodes: number;
  readonly totalEdges: number;
} {
  const nodesWithDegrees = computeDegrees(payload.nodes, payload.edges);
  const nodeById = new Map(nodesWithDegrees.map((node) => [node.id, node]));

  const resolvedCenterId = nodeById.has(centerNodeId)
    ? centerNodeId
    : nodeById.has(toDocNodeId(centerNodeId))
      ? toDocNodeId(centerNodeId)
      : centerNodeId;

  if (!nodeById.has(resolvedCenterId)) {
    return {
      resolvedCenterId,
      nodes: [],
      edges: [],
      truncated: false,
      totalNodes: 0,
      totalEdges: 0,
    };
  }

  const adjacency = new Map<string, string[]>();
  const addNeighbor = (from: string, to: string): void => {
    let list = adjacency.get(from);
    if (list === undefined) {
      list = [];
      adjacency.set(from, list);
    }
    list.push(to);
  };
  for (const edge of payload.edges) {
    addNeighbor(edge.sourceId, edge.targetId);
    if (edge.targetId !== edge.sourceId) {
      addNeighbor(edge.targetId, edge.sourceId);
    }
  }
  for (const [key, list] of adjacency) {
    list.sort((a, b) => {
      const degDiff =
        (nodeById.get(b)?.degree ?? 0) - (nodeById.get(a)?.degree ?? 0);
      return degDiff !== 0 ? degDiff : compareStrings(a, b);
    });
    adjacency.set(key, [...new Set(list)]);
  }

  const distanceById = new Map<string, number>([[resolvedCenterId, 0]]);
  const queue: string[] = [resolvedCenterId];
  let truncated = false;

  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentDepth = distanceById.get(current)!;
    if (currentDepth >= hops) {
      continue;
    }
    const neighbors = adjacency.get(current) ?? [];
    for (const neighbor of neighbors) {
      if (distanceById.has(neighbor)) {
        continue;
      }
      if (distanceById.size >= maxNodes) {
        truncated = true;
        break;
      }
      distanceById.set(neighbor, currentDepth + 1);
      queue.push(neighbor);
    }
    if (truncated && distanceById.size >= maxNodes) {
      break;
    }
  }

  const keptNodes: VaultProjectionNode[] = [];
  for (const [nodeId, distance] of distanceById) {
    const base = nodeById.get(nodeId);
    if (base !== undefined) {
      keptNodes.push({ ...base, hopDistance: distance });
    }
  }
  keptNodes.sort((a, b) => {
    const distDiff = (a.hopDistance ?? 0) - (b.hopDistance ?? 0);
    if (distDiff !== 0) {
      return distDiff;
    }
    if (a.degree !== b.degree) {
      return b.degree - a.degree;
    }
    return compareStrings(a.id, b.id);
  });

  const allLocalEdges = payload.edges.filter(
    (edge) =>
      distanceById.has(edge.sourceId) && distanceById.has(edge.targetId),
  );

  let keptEdges = allLocalEdges;
  if (allLocalEdges.length > maxEdges) {
    const degreeMap = new Map(keptNodes.map((n) => [n.id, n.degree]));
    keptEdges = [...allLocalEdges]
      .sort((a, b) => compareEdgesForPriority(a, b, degreeMap))
      .slice(0, maxEdges);
    truncated = true;
  }

  return {
    resolvedCenterId,
    nodes: keptNodes,
    edges: keptEdges,
    truncated,
    totalNodes: distanceById.size,
    totalEdges: allLocalEdges.length,
  };
}

function parseJsonRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw.length === 0) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function computeL0Digest(vaultDb: VaultDatabase): string {
  const locators = vaultDb.listAllLocators();
  const chunkSummary = vaultDb.adapter
    .prepare<{ cnt: number; max_seq: number | null }>(
      "SELECT COUNT(*) AS cnt, MAX(commit_seq) AS max_seq FROM source_chunks",
    )
    .get();
  const parts = locators.map(
    (loc) =>
      `${loc.docId}|${loc.status}|${loc.contentSha256}|${loc.canonicalPath}|${String(loc.mtimeMs)}`,
  );
  parts.push(
    `chunks:${String(chunkSummary?.cnt ?? 0)}:${String(chunkSummary?.max_seq ?? 0)}`,
  );
  return sha256HexNode(parts.join("\n"));
}

function readHeadCacheMetaRow(
  vaultDb: VaultDatabase,
): HeadProjectionCacheMeta | null {
  const row = vaultDb.adapter
    .prepare<SqliteRow>(
      `SELECT
         head_commit_seq,
         head_commit_id,
         state_hash,
         l0_digest,
         coverage,
         node_count,
         edge_count,
         rebuilt_at
       FROM kvcs_head_projection_meta
       WHERE cache_id = 1`,
    )
    .get();
  if (row === undefined) {
    return null;
  }
  return {
    headCommitSeq: Number(row.head_commit_seq),
    headCommitId:
      row.head_commit_id === null ? null : String(row.head_commit_id),
    stateHash: String(row.state_hash),
    l0Digest: String(row.l0_digest ?? ""),
    coverage: String(row.coverage ?? "L0_ONLY") as ProjectionCoverageTier,
    nodeCount: Number(row.node_count),
    edgeCount: Number(row.edge_count),
    rebuiltAt: String(row.rebuilt_at),
  };
}

function mapCachedNodeRow(row: SqliteRow): VaultProjectionNode {
  return {
    id: String(row.node_id),
    layer: String(row.layer) as ProjectionLayer,
    kind: String(row.kind) as ProjectionNodeKind,
    label: String(row.label),
    entityType: row.entity_type === null ? null : String(row.entity_type),
    docId: row.doc_id === null ? null : String(row.doc_id),
    canonicalPath:
      row.canonical_path === null ? null : String(row.canonical_path),
    mediaKind:
      row.media_kind === null ? null : (String(row.media_kind) as DocMediaKind),
    docStatus:
      row.doc_status === null
        ? null
        : (String(row.doc_status) as DocLocatorStatus),
    scopeId: row.scope_id === null ? null : String(row.scope_id),
    clusterId: row.cluster_id === null ? null : String(row.cluster_id),
    clusterIds: parseJsonStringArray(row.cluster_ids_json),
    commitId: row.commit_id === null ? null : String(row.commit_id),
    revealOrdinal:
      row.reveal_ordinal === null ? null : Number(row.reveal_ordinal),
    degree: Number(row.degree),
    hopDistance: null,
    metadata: parseJsonRecord(row.metadata_json),
  };
}

function mapCachedEdgeRow(row: SqliteRow): VaultProjectionEdge {
  const parsedEvidence = parseJsonRecord(row.evidence_json);
  const hasEvidence =
    row.evidence_json !== null && Object.keys(parsedEvidence).length > 0;
  return {
    id: String(row.edge_id),
    layer: String(row.layer) as ProjectionLayer,
    kind: String(row.kind) as ProjectionEdgeKind,
    sourceId: String(row.source_id),
    targetId: String(row.target_id),
    predicate: String(row.predicate),
    tmsStatus: String(row.tms_status) as ProjectionTmsStatus,
    epistemicStatus:
      row.epistemic_status === null ? null : String(row.epistemic_status),
    scopeId: row.scope_id === null ? null : String(row.scope_id),
    commitId: row.commit_id === null ? null : String(row.commit_id),
    revealOrdinal:
      row.reveal_ordinal === null ? null : Number(row.reveal_ordinal),
    docId: row.doc_id === null ? null : String(row.doc_id),
    evidence: hasEvidence
      ? {
          docId:
            typeof parsedEvidence.docId === "string"
              ? parsedEvidence.docId
              : null,
          blockId:
            typeof parsedEvidence.blockId === "string"
              ? parsedEvidence.blockId
              : null,
          charStart:
            typeof parsedEvidence.charStart === "number"
              ? parsedEvidence.charStart
              : null,
          charEnd:
            typeof parsedEvidence.charEnd === "number"
              ? parsedEvidence.charEnd
              : null,
          quote:
            typeof parsedEvidence.quote === "string"
              ? parsedEvidence.quote
              : null,
          quoteSha256:
            typeof parsedEvidence.quoteSha256 === "string"
              ? parsedEvidence.quoteSha256
              : null,
        }
      : null,
    metadata: parseJsonRecord(row.metadata_json),
  };
}

function loadPayloadFromHeadCache(
  vaultDb: VaultDatabase,
  meta: HeadProjectionCacheMeta,
  options: ProjectSemanticGraphOptions,
): InternalGraphPayload {
  const includeL1 = options.includeL1 !== false;
  const includeInvalidated = options.includeInvalidated === true;
  const includeNeedsReview = options.includeNeedsReview !== false;
  const includeIdentityLinks = options.includeIdentityLinks !== false;

  const nodeRows = includeL1
    ? vaultDb.adapter
        .prepare<SqliteRow>(
          `SELECT * FROM kvcs_head_nodes
           ORDER BY degree DESC, node_id ASC`,
        )
        .all()
    : vaultDb.adapter
        .prepare<SqliteRow>(
          `SELECT * FROM kvcs_head_nodes
           WHERE layer = 'L0'
           ORDER BY degree DESC, node_id ASC`,
        )
        .all();

  const edgeRows = includeL1
    ? vaultDb.adapter
        .prepare<SqliteRow>(
          `SELECT * FROM kvcs_head_edges
           ORDER BY edge_id ASC`,
        )
        .all()
    : vaultDb.adapter
        .prepare<SqliteRow>(
          `SELECT * FROM kvcs_head_edges
           WHERE layer = 'L0'
           ORDER BY edge_id ASC`,
        )
        .all();

  const allNodes = nodeRows.map(mapCachedNodeRow);
  const edges: VaultProjectionEdge[] = [];
  const edgeEndpointIds = new Set<string>();
  let hiddenInvalidatedCount = 0;

  for (const row of edgeRows) {
    const edge = mapCachedEdgeRow(row);
    if (edge.layer === "L1") {
      if (!includeIdentityLinks && edge.kind === "identity_link") {
        continue;
      }
      if (edge.tmsStatus === "INVALIDATED" && !includeInvalidated) {
        hiddenInvalidatedCount += 1;
        continue;
      }
      if (edge.tmsStatus === "NEEDS_REVIEW" && !includeNeedsReview) {
        continue;
      }
    }
    edges.push(edge);
    edgeEndpointIds.add(edge.sourceId);
    edgeEndpointIds.add(edge.targetId);
  }

  const nodes = allNodes.filter(
    (node) =>
      node.layer !== "L1" ||
      node.metadata.inferredFromAssertion !== true ||
      edgeEndpointIds.has(node.id),
  );

  return {
    nodes,
    edges,
    hiddenInvalidatedCount,
    l0Only: meta.coverage === "L0_ONLY",
    coverage: meta.coverage,
    stateHash: meta.stateHash,
  };
}

function buildClusterMetaFromCachedNodes(
  nodes: readonly VaultProjectionNode[],
): ReadonlyMap<
  string,
  {
    readonly label: string;
    readonly colorToken: AccentSeedId | null;
    readonly kind: "folder" | "file_group";
  }
> {
  const map = new Map<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >();
  for (const node of nodes) {
    if (node.kind !== "document") {
      continue;
    }
    for (const clusterId of node.clusterIds) {
      if (map.has(clusterId)) {
        continue;
      }
      if (clusterId.startsWith("folder:")) {
        map.set(clusterId, {
          label: clusterId.slice("folder:".length),
          colorToken: null,
          kind: "folder",
        });
      } else if (clusterId.startsWith("group:")) {
        map.set(clusterId, {
          label: clusterId.slice("group:".length),
          colorToken: null,
          kind: "file_group",
        });
      }
    }
  }
  return map;
}

/**
 * Checks whether the materialized `HEAD` SQLite projection cache in `vaultDb`
 * is present and matches both `ledger`'s `HEAD` commit sequence/ID and the current L0 digest.
 *
 * Complexity: Time `O(D)` in `doc_locators` rows; Space `O(D)`.
 *
 * @param vaultDb Open `VaultDatabase` containing the v3 `kvcs_head_*` cache tables.
 * @param ledger Open `KvcsVaultLedger` providing live `HEAD` commit sequence and ID.
 * @returns Validation report indicating whether the cache is a `"hit"`, `"cold"`, `"head_commit_mismatch"`, or `"l0_digest_mismatch"`.
 */
export function checkHeadProjectionCache(
  vaultDb: VaultDatabase,
  ledger: KvcsVaultLedger,
): HeadProjectionCacheValidation {
  const ledgerHeadCommitSeq = ledger.getHeadCommitSeq();
  const ledgerHeadCommitId = ledger.getHeadCommitId();
  const meta = readHeadCacheMetaRow(vaultDb);

  if (meta === null) {
    return {
      valid: false,
      reason: "cold",
      cachedHeadCommitSeq: null,
      ledgerHeadCommitSeq,
      cachedHeadCommitId: null,
      ledgerHeadCommitId,
      rebuiltAt: null,
    };
  }

  if (
    meta.headCommitSeq !== ledgerHeadCommitSeq ||
    meta.headCommitId !== ledgerHeadCommitId
  ) {
    return {
      valid: false,
      reason: "head_commit_mismatch",
      cachedHeadCommitSeq: meta.headCommitSeq,
      ledgerHeadCommitSeq,
      cachedHeadCommitId: meta.headCommitId,
      ledgerHeadCommitId,
      rebuiltAt: meta.rebuiltAt,
    };
  }

  const currentL0Digest = computeL0Digest(vaultDb);
  if (meta.l0Digest !== currentL0Digest) {
    return {
      valid: false,
      reason: "l0_digest_mismatch",
      cachedHeadCommitSeq: meta.headCommitSeq,
      ledgerHeadCommitSeq,
      cachedHeadCommitId: meta.headCommitId,
      ledgerHeadCommitId,
      rebuiltAt: meta.rebuiltAt,
    };
  }

  return {
    valid: true,
    reason: "hit",
    cachedHeadCommitSeq: meta.headCommitSeq,
    ledgerHeadCommitSeq,
    cachedHeadCommitId: meta.headCommitId,
    ledgerHeadCommitId,
    rebuiltAt: meta.rebuiltAt,
  };
}

/**
 * Convenience predicate returning `true` iff `checkHeadProjectionCache(vaultDb, ledger).valid` is `true`.
 *
 * @param vaultDb Open `VaultDatabase`.
 * @param ledger Open `KvcsVaultLedger`.
 * @returns `true` when the materialized `HEAD` SQLite cache is current.
 */
export function isHeadProjectionCacheValid(
  vaultDb: VaultDatabase,
  ledger: KvcsVaultLedger,
): boolean {
  return checkHeadProjectionCache(vaultDb, ledger).valid;
}

/**
 * Drops all rows from the disposable materialized `HEAD` SQLite projection cache.
 *
 * @param vaultDb Writable `VaultDatabase` handle.
 * @throws {KvcsLedgerGuardError} If `vaultDb` is read-only.
 */
export function clearHeadProjectionCache(vaultDb: VaultDatabase): void {
  vaultDb.clearHeadProjectionCache();
}

/**
 * Rebuilds the disposable materialized `HEAD` SQLite read cache (`kvcs_head_projection_meta`,
 * `kvcs_head_nodes`, `kvcs_head_edges`) deterministically from `@kvcs/core` WASM `project()`
 * and Vault `doc_locators` / `source_chunks`.
 *
 * Complexity: Time `O(N + E)` for node/edge materialization; Space `O(N + E)`.
 *
 * @param vaultDb Writable `VaultDatabase` handle.
 * @param ledger Open `KvcsVaultLedger` serving as the deterministic KVCS truth source.
 * @param options Optional `docTexts`, `fileGroups`, and clock callback for cache timestamps.
 * @returns Written `HeadProjectionCacheMeta` summary.
 * @throws {KvcsLedgerGuardError} If `vaultDb` is read-only.
 */
export function rebuildHeadProjectionCache(
  vaultDb: VaultDatabase,
  ledger: KvcsVaultLedger,
  options: RebuildHeadProjectionCacheOptions = {},
): HeadProjectionCacheMeta {
  if (vaultDb.isReadonly) {
    throw new KvcsLedgerGuardError(
      "READONLY_LEDGER",
      "Cannot rebuildHeadProjectionCache on a read-only VaultDatabase.",
    );
  }

  const headCommitSeq = ledger.getHeadCommitSeq();
  const headCommitId = ledger.getHeadCommitId();
  const horizon: ResolvedHorizon = {
    isHeadQuery: true,
    headCommitSeq,
    headCommitId,
    asOfCommitSeq: headCommitSeq,
    asOfCommitId: headCommitId,
    asOfTimestamp: null,
    asOfDate: null,
    revArg: undefined,
    hasCommitsAtTarget: headCommitSeq > 0,
  };

  const { payload } = buildFullGraphFromSources(
    ledger,
    vaultDb,
    horizon,
    {
      ledger,
      vaultDb,
      docTexts: options.docTexts,
      fileGroups: options.fileGroups,
    },
    true,
  );

  // Compute default-visible degree (L0 + non-invalidated L1 edges) for fast top-degree ordering.
  const defaultVisibleEdges = payload.edges.filter(
    (edge) => edge.layer === "L0" || edge.tmsStatus !== "INVALIDATED",
  );
  const nodesWithDefaultDegree = computeDegrees(
    payload.nodes,
    defaultVisibleEdges,
  );
  const l0Digest = computeL0Digest(vaultDb);
  const rebuiltAt = (options.nowIso ?? (() => new Date().toISOString()))();

  vaultDb.adapter.transaction(() => {
    vaultDb.adapter.prepare("DELETE FROM kvcs_head_edges").run();
    vaultDb.adapter.prepare("DELETE FROM kvcs_head_nodes").run();
    vaultDb.adapter.prepare("DELETE FROM kvcs_head_projection_meta").run();

    vaultDb.adapter
      .prepare(
        `INSERT INTO kvcs_head_projection_meta (
           cache_id,
           head_commit_seq,
           head_commit_id,
           state_hash,
           l0_digest,
           coverage,
           node_count,
           edge_count,
           rebuilt_at
         ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        headCommitSeq,
        headCommitId,
        payload.stateHash,
        l0Digest,
        payload.coverage,
        nodesWithDefaultDegree.length,
        payload.edges.length,
        rebuiltAt,
      );

    const insertNode = vaultDb.adapter.prepare(
      `INSERT INTO kvcs_head_nodes (
         node_id,
         layer,
         kind,
         label,
         entity_type,
         doc_id,
         canonical_path,
         media_kind,
         doc_status,
         scope_id,
         cluster_id,
         cluster_ids_json,
         commit_id,
         reveal_ordinal,
         degree,
         metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const node of nodesWithDefaultDegree) {
      insertNode.run(
        node.id,
        node.layer,
        node.kind,
        node.label,
        node.entityType,
        node.docId,
        node.canonicalPath,
        node.mediaKind,
        node.docStatus,
        node.scopeId,
        node.clusterId,
        JSON.stringify(node.clusterIds),
        node.commitId,
        node.revealOrdinal,
        node.degree,
        JSON.stringify(node.metadata),
      );
    }

    const insertEdge = vaultDb.adapter.prepare(
      `INSERT INTO kvcs_head_edges (
         edge_id,
         layer,
         kind,
         source_id,
         target_id,
         predicate,
         tms_status,
         epistemic_status,
         scope_id,
         commit_id,
         reveal_ordinal,
         doc_id,
         evidence_json,
         metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const edge of payload.edges) {
      insertEdge.run(
        edge.id,
        edge.layer,
        edge.kind,
        edge.sourceId,
        edge.targetId,
        edge.predicate,
        edge.tmsStatus,
        edge.epistemicStatus,
        edge.scopeId,
        edge.commitId,
        edge.revealOrdinal,
        edge.docId,
        edge.evidence === null ? null : JSON.stringify(edge.evidence),
        JSON.stringify(edge.metadata),
      );
    }
  });

  return {
    headCommitSeq,
    headCommitId,
    stateHash: payload.stateHash,
    l0Digest,
    coverage: payload.coverage,
    nodeCount: nodesWithDefaultDegree.length,
    edgeCount: payload.edges.length,
    rebuiltAt,
  };
}

function resolveGraphPayloadWithCache(
  options: ProjectSemanticGraphOptions,
  horizon: ResolvedHorizon,
): {
  readonly payload: InternalGraphPayload;
  readonly fromCache: boolean;
  readonly cacheStatus: ProjectionCacheStatus;
  readonly clusterMetaById: ReadonlyMap<
    string,
    {
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
      readonly kind: "folder" | "file_group";
    }
  >;
} {
  const hasOverlay =
    options.docTexts !== undefined ||
    (options.fileGroups !== undefined && options.fileGroups.length > 0) ||
    options.includeGroundingEdges === true;

  if (
    horizon.isHeadQuery &&
    !hasOverlay &&
    options.vaultDb !== undefined &&
    options.ledger !== undefined
  ) {
    const validation = checkHeadProjectionCache(
      options.vaultDb,
      options.ledger,
    );
    if (validation.valid) {
      const meta = readHeadCacheMetaRow(options.vaultDb)!;
      const payload = loadPayloadFromHeadCache(options.vaultDb, meta, options);
      return {
        payload,
        fromCache: true,
        cacheStatus: "hit",
        clusterMetaById: buildClusterMetaFromCachedNodes(payload.nodes),
      };
    }

    if (options.autoWarmCache === true && !options.vaultDb.isReadonly) {
      rebuildHeadProjectionCache(options.vaultDb, options.ledger);
      const meta = readHeadCacheMetaRow(options.vaultDb)!;
      const payload = loadPayloadFromHeadCache(options.vaultDb, meta, options);
      return {
        payload,
        fromCache: false,
        cacheStatus: validation.reason === "cold" ? "miss" : "stale",
        clusterMetaById: buildClusterMetaFromCachedNodes(payload.nodes),
      };
    }

    const built = buildFullGraphFromSources(
      options.ledger,
      options.vaultDb,
      horizon,
      options,
      false,
    );
    return {
      payload: built.payload,
      fromCache: false,
      cacheStatus: validation.reason === "cold" ? "miss" : "stale",
      clusterMetaById: built.clusterMetaById,
    };
  }

  const built = buildFullGraphFromSources(
    options.ledger,
    options.vaultDb,
    horizon,
    options,
    false,
  );
  return {
    payload: built.payload,
    fromCache: false,
    cacheStatus: "bypassed",
    clusterMetaById: built.clusterMetaById,
  };
}

/**
 * Projects a bounded global L0+L1 semantic knowledge graph over `@kvcs/core`
 * WASM `project()` and Vault SQLite `doc_locators` / `source_chunks`.
 *
 * - Always omits physical OS folder nodes (carrying folders and File Groups solely as cluster metadata).
 * - Hides `INVALIDATED` assertions by default (`includeInvalidated: false`).
 * - Uses the materialized `HEAD` SQLite cache when valid and at `HEAD`; transparently
 *   falls back to `@kvcs/core` WASM `project()` when `asOfCommitSeq`, `asOfTimestamp`,
 *   horizon bounds, or a cold/stale cache is encountered.
 *
 * Complexity: Time `O(V log V + E log E)` for degree ranking and bounding; Space `O(V + E)`.
 *
 * @param options Projection target (`ledger` / `vaultDb`), layer toggles, TMS filters, bounds, and `as-of` horizon.
 * @returns Bounded `VaultSemanticProjection` with counts, clusters, coverage flags, and cache telemetry.
 * @throws {Error} If neither `ledger` nor `vaultDb` is provided or bounds/timestamps are invalid.
 */
export function projectGlobalGraph(
  options: ProjectSemanticGraphOptions,
): VaultSemanticProjection {
  if (options.ledger === undefined && options.vaultDb === undefined) {
    throw new Error(
      "projectGlobalGraph requires at least one of `ledger` or `vaultDb`.",
    );
  }
  const maxNodes = validatePositiveInt(
    options.maxNodes,
    DEFAULT_GLOBAL_MAX_NODES,
    "maxNodes",
  );
  const maxEdges = validatePositiveInt(
    options.maxEdges,
    DEFAULT_GLOBAL_MAX_EDGES,
    "maxEdges",
  );
  const horizon = resolveHorizon(options.ledger, options);
  const { payload, fromCache, cacheStatus, clusterMetaById } =
    resolveGraphPayloadWithCache(options, horizon);

  const bounded = applyGlobalTopDegreeBounding(payload, maxNodes, maxEdges);
  return finalizeProjection(
    bounded.nodes,
    bounded.edges,
    payload.hiddenInvalidatedCount,
    payload.l0Only,
    payload.coverage,
    payload.stateHash,
    horizon,
    fromCache,
    cacheStatus,
    bounded.truncated,
    null,
    null,
    clusterMetaById,
    bounded.totalNodes,
    bounded.totalEdges,
  );
}

/**
 * Projects an N-hop BFS local neighborhood around `centerNodeId` over the
 * L0+L1 Vault semantic graph, honoring TMS visibility filters, bounded `maxNodes` /
 * `maxEdges`, `as-of` time travel, and the materialized `HEAD` SQLite cache.
 *
 * Complexity: Time `O(V + E)` for BFS traversal; Space `O(V + E)`.
 *
 * @param centerNodeId Target entity ID (e.g. `"ent:alice"`) or document node ID (`"doc:doc-1"` or `"doc-1"`).
 * @param options Projection target (`ledger` / `vaultDb`), `hops`, bounds, TMS toggles, and `as-of` horizon.
 * @returns Bounded `VaultSemanticProjection` annotated with `hopDistance` from `centerNodeId`.
 * @throws {Error} If `centerNodeId` is blank, neither `ledger` nor `vaultDb` is provided, or bounds/hops are invalid.
 */
export function projectLocalSubgraph(
  centerNodeId: string,
  options: ProjectLocalSubgraphOptions,
): VaultSemanticProjection {
  const trimmedCenter = centerNodeId.trim();
  if (trimmedCenter.length === 0) {
    throw new Error("projectLocalSubgraph requires a non-empty centerNodeId.");
  }
  if (options.ledger === undefined && options.vaultDb === undefined) {
    throw new Error(
      "projectLocalSubgraph requires at least one of `ledger` or `vaultDb`.",
    );
  }
  const hops = validateNonNegativeInt(options.hops, DEFAULT_LOCAL_HOPS, "hops");
  const maxNodes = validatePositiveInt(
    options.maxNodes,
    DEFAULT_LOCAL_MAX_NODES,
    "maxNodes",
  );
  const maxEdges = validatePositiveInt(
    options.maxEdges,
    DEFAULT_LOCAL_MAX_EDGES,
    "maxEdges",
  );

  const horizon = resolveHorizon(options.ledger, options);
  const { payload, fromCache, cacheStatus, clusterMetaById } =
    resolveGraphPayloadWithCache(options, horizon);

  const local = runLocalBfsSubgraph(
    payload,
    trimmedCenter,
    hops,
    maxNodes,
    maxEdges,
  );

  return finalizeProjection(
    local.nodes,
    local.edges,
    payload.hiddenInvalidatedCount,
    payload.l0Only,
    payload.coverage,
    payload.stateHash,
    horizon,
    fromCache,
    cacheStatus,
    local.truncated,
    local.resolvedCenterId,
    hops,
    clusterMetaById,
    local.totalNodes,
    local.totalEdges,
  );
}
