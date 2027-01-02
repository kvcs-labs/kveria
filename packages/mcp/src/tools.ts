import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  checkCaseOnlyPathCollision,
  computeQuoteHash,
  evaluateCapabilityAccess,
  validateSafeRegexPattern,
} from "@kveria/core";
import {
  fuzzyFindVaultFiles,
  grepVaultSources,
  runKvcsQcceQuery,
} from "@kveria/retrieval";
import {
  allocateNonCollidingFileName,
  assertSourceRefWritable,
  checkCreatedPathGlobVisibility,
  resolveVaultCreationTarget,
  resolveVaultSourceMount,
  validateSafeVaultSegmentName,
  VaultTargetError,
} from "@kveria/storage";
import {
  KveriaMcpError,
  type KveriaMcpServerOptions,
  type KveriaMcpVaultAcl,
  type McpAssertionProposal,
  type McpEvidenceRecord,
  type McpGetEvidenceInput,
  type McpGetEvidenceResult,
  type McpProposalDecision,
  type McpProposeAssertionInput,
  type McpQueryClosureInput,
  type McpQueryClosureResult,
  type McpReadSpanInput,
  type McpReadSpanResult,
  type McpVaultCreateNoteInput,
  type McpVaultCreateNoteResult,
  type McpVaultFuzzyFindInput,
  type McpVaultFuzzyFindResult,
  type McpVaultGrepInput,
  type McpVaultGrepResult,
} from "./types.ts";

/** Hard ceiling for `vault_read_span` reads in bytes (64 KiB). */
export const MAX_MCP_SPAN_BYTES = 65_536;

const PAST_EOF_CHAR_COUNT_CHUNK_BYTES = 64 * 1024;

const DEFAULT_MAX_CARDS = 8;
const DEFAULT_MAX_CONTEXT_BYTES = 4096;
const DEFAULT_HOPS = 2;
const DATE_YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;

type SourceChunkRow = {
  readonly chunk_id: string;
  readonly doc_id: string;
  readonly start_offset: number;
  readonly end_offset: number;
  readonly quote_sha256: string;
  readonly content: string;
};

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_YYYY_MM_DD_RE.test(dateStr)) {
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

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveManifestCapabilities(
  acl: KveriaMcpVaultAcl,
): readonly string[] {
  if (typeof acl.manifestDeclared === "boolean") {
    return acl.manifestDeclared ? ["vault:read", "vault:write"] : [];
  }
  if (acl.manifestDeclared !== undefined) {
    return acl.manifestDeclared;
  }
  return ["vault:read", "vault:write"];
}

function resolveActualManifestSha256(acl: KveriaMcpVaultAcl): string {
  if (typeof acl.manifestHashVerified === "string") {
    return acl.manifestHashVerified;
  }
  if (acl.manifestHashVerified === false) {
    const expected = acl.manifestSha256.trim().toLowerCase();
    return expected === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
  }
  return acl.manifestSha256;
}

/**
 * Enforces the 6-layer capability permission lattice and optional `SourceRef`
 * ACL boundary for an MCP tool invocation.
 *
 * @param acl Active Vault-scoped MCP ACL descriptor.
 * @param capability Requested Vault capability (`"vault:read"` or `"vault:write"`).
 * @param requestedSourceRefId Optional target `SourceRef.id` to verify against `acl.allowedSourceRefIds`.
 * @param activeVaultId Active Vault ID resolved from the loaded manifest (defaults to `acl.vaultId`).
 * @throws {KveriaMcpError} With `CAPABILITY_DENIED`, `CAPABILITY_PROMPT_REQUIRED`, or `SCOPE_FORBIDDEN`.
 */
export function assertMcpCapability(
  acl: KveriaMcpVaultAcl,
  capability: "vault:read" | "vault:write",
  requestedSourceRefId?: string,
  activeVaultId: string = acl.vaultId,
): void {
  const decision = evaluateCapabilityAccess({
    pluginId: acl.clientId,
    capability,
    manifestCapabilities: resolveManifestCapabilities(acl),
    expectedManifestSha256: acl.manifestSha256,
    actualManifestSha256: resolveActualManifestSha256(acl),
    globalPluginsEnabled: acl.globalPluginsEnabled,
    profileGrantMode: acl.profileGrants[capability] ?? "deny",
    allowedVaultIds: acl.allowedVaultIds ?? [acl.vaultId],
    activeVaultId,
    runtimeSandboxPassed: acl.runtimeSandboxPassed ?? true,
  });

  if (decision.verdict === "prompt") {
    throw new KveriaMcpError(
      "CAPABILITY_PROMPT_REQUIRED",
      `Capability "${capability}" requires explicit user approval (${decision.reasonCode}).`,
      {
        capability,
        clientId: acl.clientId,
        blockingLayer: decision.blockingLayer,
        reasonCode: decision.reasonCode,
      },
    );
  }

  if (decision.verdict !== "allow") {
    throw new KveriaMcpError(
      "CAPABILITY_DENIED",
      `Capability "${capability}" denied by security lattice (${decision.reasonCode}).`,
      {
        capability,
        clientId: acl.clientId,
        blockingLayer: decision.blockingLayer,
        reasonCode: decision.reasonCode,
      },
    );
  }

  if (
    requestedSourceRefId !== undefined &&
    acl.allowedSourceRefIds !== undefined &&
    !acl.allowedSourceRefIds.includes(requestedSourceRefId)
  ) {
    throw new KveriaMcpError(
      "SCOPE_FORBIDDEN",
      `SourceRef "${requestedSourceRefId}" is outside the allowed MCP Vault ACL scope.`,
      {
        requestedSourceRefId,
        allowedSourceRefIds: acl.allowedSourceRefIds,
      },
    );
  }
}

/**
 * Computes the effective K-7 reveal horizon by taking the minimum of requested,
 * ACL, and manifest bounds.
 *
 * @param requested Caller-requested reveal ordinal limit.
 * @param aclMax ACL-configured reveal ordinal ceiling.
 * @param manifestMax Vault manifest commit horizon ceiling.
 * @returns Effective reveal ordinal ceiling, or `null` when unbounded.
 */
export function resolveEffectiveHorizon(
  requested: number | null | undefined,
  aclMax: number | null | undefined,
  manifestMax: number | undefined,
): number | null {
  if (requested !== undefined && requested !== null) {
    if (!Number.isInteger(requested) || requested < 0) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `maxRevealOrdinal must be a non-negative integer; received ${String(requested)}.`,
      );
    }
  }
  if (aclMax !== undefined && aclMax !== null) {
    if (!Number.isInteger(aclMax) || aclMax < 0) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `ACL maxRevealOrdinal must be a non-negative integer; received ${String(aclMax)}.`,
      );
    }
  }

  const bounds: number[] = [];
  if (requested !== undefined && requested !== null) {
    bounds.push(requested);
  }
  if (aclMax !== undefined && aclMax !== null) {
    bounds.push(aclMax);
  }
  if (manifestMax !== undefined) {
    bounds.push(manifestMax);
  }
  return bounds.length === 0 ? null : Math.min(...bounds);
}

/**
 * Computes the effective K-7 `asOf` date ceiling by taking the earlier of the
 * requested and ACL dates.
 *
 * @param requested Caller-requested `YYYY-MM-DD` date.
 * @param aclAsOf ACL-configured `YYYY-MM-DD` ceiling.
 * @returns Effective `YYYY-MM-DD` ceiling, or `null` when unbounded.
 */
export function resolveEffectiveAsOf(
  requested: string | null | undefined,
  aclAsOf: string | null | undefined,
): string | null {
  const cleanRequested =
    requested !== undefined && requested !== null && requested.trim().length > 0
      ? requested.trim()
      : null;
  if (cleanRequested !== null && !isValidCalendarDate(cleanRequested)) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Invalid asOf date "${cleanRequested}". Expected YYYY-MM-DD.`,
    );
  }

  const cleanAcl =
    aclAsOf !== undefined && aclAsOf !== null && aclAsOf.trim().length > 0
      ? aclAsOf.trim()
      : null;
  if (cleanAcl !== null && !isValidCalendarDate(cleanAcl)) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Invalid ACL asOf date "${cleanAcl}". Expected YYYY-MM-DD.`,
    );
  }

  if (cleanAcl === null) {
    return cleanRequested;
  }
  if (cleanRequested === null) {
    return cleanAcl;
  }
  return cleanRequested <= cleanAcl ? cleanRequested : cleanAcl;
}

/**
 * Resolves the set of non-retracted document IDs belonging to allowed
 * `SourceRef` entries under the active MCP ACL.
 *
 * @param options MCP server options containing the ACL and database.
 * @returns Allowed `docId` set, or `undefined` when unrestricted.
 */
export function resolveAllowedDocIdSet(
  options: KveriaMcpServerOptions,
): ReadonlySet<string> | undefined {
  const { acl, database } = options;
  if (acl.allowedSourceRefIds === undefined) {
    return undefined;
  }
  const allowed = new Set<string>();
  for (const sourceRefId of acl.allowedSourceRefIds) {
    const locators = database.listLocatorsBySource(sourceRefId);
    for (const locator of locators) {
      if (locator.status !== "retracted") {
        allowed.add(locator.docId);
      }
    }
  }
  return allowed;
}

/**
 * Checks whether a path segment names a sensitive file or directory that must
 * never be exposed through Vault read/write tools.
 *
 * @param segment Single relative path segment.
 * @returns `true` if the segment is sensitive.
 */
export function isSensitivePathSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  if (
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower === ".ssh" ||
    lower === ".git" ||
    lower.startsWith("vault.sqlite") ||
    lower.endsWith(".sqlite") ||
    lower.includes(".sqlite-") ||
    lower.endsWith(".pem") ||
    lower.endsWith(".key")
  ) {
    return true;
  }
  return false;
}

function validateRelativeSpanPath(relativePath: string): readonly string[] {
  const trimmed = relativePath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "relativePath must be a non-empty relative path without null bytes.",
    );
  }

  if (
    isAbsolute(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    WINDOWS_DRIVE_RE.test(trimmed)
  ) {
    throw new KveriaMcpError(
      "PATH_TRAVERSAL",
      `Absolute paths are forbidden in vault_read_span: "${relativePath}".`,
    );
  }

  const normalizedSlashes = trimmed.replace(/\\/g, "/");
  const segments = normalizedSlashes.split("/");
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") {
      throw new KveriaMcpError(
        "PATH_TRAVERSAL",
        `Path traversal or empty segment is forbidden in vault_read_span: "${relativePath}".`,
      );
    }
    if (isSensitivePathSegment(segment)) {
      throw new KveriaMcpError(
        "SENSITIVE_PATH",
        `Access to sensitive path segment "${segment}" is forbidden.`,
      );
    }
  }

  return segments;
}

function isInsideRealRoot(realRoot: string, realTarget: string): boolean {
  const rel = relative(realRoot, realTarget);
  return (
    rel.length > 0 &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function utf8SequenceLength(leadByte: number): number {
  if ((leadByte & 0x80) === 0) {
    return 1;
  }
  if ((leadByte & 0xe0) === 0xc0) {
    return 2;
  }
  if ((leadByte & 0xf0) === 0xe0) {
    return 3;
  }
  if ((leadByte & 0xf8) === 0xf0) {
    return 4;
  }
  return 1;
}

function alignUtf8StartBoundary(bytes: Buffer, offset: number): number {
  let cursor = Math.max(0, Math.min(offset, bytes.length));
  while (cursor < bytes.length && (bytes[cursor]! & 0xc0) === 0x80) {
    cursor += 1;
  }
  return cursor;
}

function alignUtf8EndBoundary(
  bytes: Buffer,
  startByte: number,
  endByte: number,
  hasMoreTrailingBytes: boolean,
): number {
  let cursor = Math.max(startByte, Math.min(endByte, bytes.length));
  if (cursor <= startByte) {
    return startByte;
  }
  if (!hasMoreTrailingBytes && cursor >= bytes.length) {
    return bytes.length;
  }
  // Scan backwards from cursor - 1 across any UTF-8 continuation bytes (10xxxxxx)
  // to find the leading byte of the sequence ending at or crossing `cursor`.
  let lead = cursor - 1;
  while (lead > startByte && (bytes[lead]! & 0xc0) === 0x80) {
    lead -= 1;
  }
  const firstByte = bytes[lead]!;
  if ((firstByte & 0xc0) === 0x80) {
    return startByte;
  }
  const expectedLen = utf8SequenceLength(firstByte);
  if (lead + expectedLen > cursor) {
    cursor = lead;
  }
  return Math.max(startByte, cursor);
}

function readExactBoundedPrefix(fd: number, byteCount: number): Buffer {
  if (byteCount <= 0) {
    return Buffer.alloc(0);
  }
  const buffer = Buffer.allocUnsafe(byteCount);
  let totalRead = 0;
  while (totalRead < byteCount) {
    const bytesRead = readSync(
      fd,
      buffer,
      totalRead,
      byteCount - totalRead,
      totalRead,
    );
    if (bytesRead === 0) {
      break;
    }
    totalRead += bytesRead;
  }
  return buffer.subarray(0, totalRead);
}

function countBoundedPrefixUtf16Length(fd: number, byteCount: number): number {
  if (byteCount <= 0) {
    return 0;
  }
  const decoder = new StringDecoder("utf8");
  const chunk = Buffer.allocUnsafe(
    Math.min(PAST_EOF_CHAR_COUNT_CHUNK_BYTES, byteCount),
  );
  let totalRead = 0;
  let charCount = 0;
  while (totalRead < byteCount) {
    const bytesRead = readSync(
      fd,
      chunk,
      0,
      Math.min(chunk.length, byteCount - totalRead),
      totalRead,
    );
    if (bytesRead === 0) {
      break;
    }
    charCount += decoder.write(chunk.subarray(0, bytesRead)).length;
    totalRead += bytesRead;
  }
  charCount += decoder.end().length;
  return charCount;
}

/**
 * Executes `kvcs_query_closure` under the 6-layer capability lattice, clamped
 * horizon bounds, K-5 grounding validation, and SourceRef ACL confinement.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Query string, horizon request, and packing budget parameters.
 * @returns Grounded, D-RR packed closure cards alongside explicit rejection counts.
 * @throws {KveriaMcpError} If `vault:read` is denied or query arguments are invalid.
 */
export function executeKvcsQueryClosure(
  options: KveriaMcpServerOptions,
  input: McpQueryClosureInput,
): McpQueryClosureResult {
  assertMcpCapability(
    options.acl,
    "vault:read",
    undefined,
    options.manifest.id,
  );

  const question = input.question.trim();
  if (question.length === 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "question must be a non-empty string.",
    );
  }

  const effectiveMaxRevealOrdinal = resolveEffectiveHorizon(
    input.maxRevealOrdinal,
    options.acl.maxRevealOrdinal,
    options.manifest.kvcsCommitHorizon,
  );
  const effectiveAsOf = resolveEffectiveAsOf(input.asOf, options.acl.asOf);
  const allowedDocIds = resolveAllowedDocIdSet(options);

  if (options.ledger.getHeadCommitSeq() === 0) {
    const ftsHits = options.database.searchChunksFts(question, 20);
    const ftsMatchedDocIds = [
      ...new Set(
        ftsHits
          .map((hit) => hit.docId)
          .filter(
            (docId) => allowedDocIds === undefined || allowedDocIds.has(docId),
          ),
      ),
    ].sort(compareStrings);
    return {
      vaultId: options.manifest.id,
      stateHash: "",
      effectiveMaxRevealOrdinal,
      effectiveAsOf,
      cards: [],
      totalCandidateCount: 0,
      rejectedUngroundedCount: 0,
      rejectedHubCount: 0,
      rejectedInvalidatedCount: 0,
      rejectedAclCount: 0,
      rejectedOutOfHorizonCount: 0,
      totalPackedBytes: 0,
      ftsMatchedDocIds,
    };
  }

  const hops = Math.max(1, Math.min(6, Math.floor(input.hops ?? DEFAULT_HOPS)));
  const maxCards = Math.max(
    1,
    Math.min(64, Math.floor(input.maxCards ?? DEFAULT_MAX_CARDS)),
  );
  const maxContextBytes = Math.max(
    128,
    Math.min(
      MAX_MCP_SPAN_BYTES,
      Math.floor(input.maxContextBytes ?? DEFAULT_MAX_CONTEXT_BYTES),
    ),
  );

  const qcce = runKvcsQcceQuery({
    ledger: options.ledger,
    database: options.database,
    question,
    maxRevealOrdinal: effectiveMaxRevealOrdinal,
    asOf: effectiveAsOf,
    scopeFilter: input.scopeFilter ?? null,
    hops,
    maxCards,
    maxContextBytes,
    includeReviewFlagged: input.includeReviewFlagged === true,
    ...(allowedDocIds !== undefined ? { allowedDocIds } : {}),
  });

  const ftsMatchedDocIds =
    allowedDocIds === undefined
      ? qcce.ftsMatchedDocIds
      : qcce.ftsMatchedDocIds.filter((docId) => allowedDocIds.has(docId));

  return {
    vaultId: options.manifest.id,
    stateHash: qcce.stateHash,
    effectiveMaxRevealOrdinal,
    effectiveAsOf,
    cards: qcce.cards,
    totalCandidateCount: qcce.totalCandidateCount,
    rejectedUngroundedCount: qcce.rejectedUngroundedCount,
    rejectedHubCount: qcce.rejectedHubCount,
    rejectedInvalidatedCount: qcce.rejectedInvalidatedCount,
    rejectedAclCount: qcce.rejectedAclCount,
    rejectedOutOfHorizonCount: qcce.rejectedOutOfHorizonCount,
    totalPackedBytes: qcce.totalPackedBytes,
    ftsMatchedDocIds,
  };
}

function isAssertionGrounded(
  evidence: Record<string, unknown> | undefined,
  sha256Hex: (input: string) => string,
): evidence is {
  readonly doc_id: string;
  readonly block_id?: string;
  readonly char_start: number;
  readonly char_end: number;
  readonly quote: string;
  readonly quote_sha256: string;
} {
  if (evidence === undefined) {
    return false;
  }
  const docId = evidence.doc_id;
  const charStart = evidence.char_start;
  const charEnd = evidence.char_end;
  const quote = evidence.quote;
  const quoteSha256 = evidence.quote_sha256;

  return (
    typeof docId === "string" &&
    docId.trim().length > 0 &&
    typeof charStart === "number" &&
    Number.isInteger(charStart) &&
    charStart >= 0 &&
    typeof charEnd === "number" &&
    Number.isInteger(charEnd) &&
    charEnd > charStart &&
    typeof quote === "string" &&
    quote.length > 0 &&
    typeof quoteSha256 === "string" &&
    quoteSha256.trim().toLowerCase() === sha256Hex(quote)
  );
}

function matchesEvidenceFilter(
  assertion: Record<string, unknown>,
  assertionIdFilter: string | undefined,
  docIdFilter: string | undefined,
  blockIdFilter: string | undefined,
): boolean {
  const assertionId =
    typeof assertion.assertion_id === "string" ? assertion.assertion_id : "";
  if (assertionIdFilter !== undefined && assertionId !== assertionIdFilter) {
    return false;
  }
  const evidence = assertion.evidence as Record<string, unknown> | undefined;
  const docId = typeof evidence?.doc_id === "string" ? evidence.doc_id : "";
  const blockId =
    typeof evidence?.block_id === "string" ? evidence.block_id : "";
  if (docIdFilter !== undefined && docId !== docIdFilter) {
    return false;
  }
  if (blockIdFilter !== undefined && blockId !== blockIdFilter) {
    return false;
  }
  return true;
}

/**
 * Executes `kvcs_get_evidence`, returning K-5 verified assertions matching
 * `assertionId`, `docId`, or `blockId` while hiding retracted, invalidated,
 * out-of-horizon, and out-of-ACL records.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Filter criteria and optional horizon parameters.
 * @returns Verified evidence entries and hidden/rejected counts.
 * @throws {KveriaMcpError} If `vault:read` is denied or no filter identifier is supplied.
 */
export function executeKvcsGetEvidence(
  options: KveriaMcpServerOptions,
  input: McpGetEvidenceInput,
): McpGetEvidenceResult {
  assertMcpCapability(
    options.acl,
    "vault:read",
    undefined,
    options.manifest.id,
  );

  const assertionIdFilter =
    input.assertionId !== undefined && input.assertionId.trim().length > 0
      ? input.assertionId.trim()
      : undefined;
  const docIdFilter =
    input.docId !== undefined && input.docId.trim().length > 0
      ? input.docId.trim()
      : undefined;
  const blockIdFilter =
    input.blockId !== undefined && input.blockId.trim().length > 0
      ? input.blockId.trim()
      : undefined;

  if (
    assertionIdFilter === undefined &&
    docIdFilter === undefined &&
    blockIdFilter === undefined
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "kvcs_get_evidence requires at least one of assertionId, docId, or blockId.",
    );
  }

  const effectiveMaxRevealOrdinal = resolveEffectiveHorizon(
    input.maxRevealOrdinal,
    options.acl.maxRevealOrdinal,
    options.manifest.kvcsCommitHorizon,
  );
  const effectiveAsOf = resolveEffectiveAsOf(input.asOf, options.acl.asOf);
  const scopeFilter = input.scopeFilter ?? null;
  const includeReviewFlagged = input.includeReviewFlagged === true;

  if (options.ledger.getHeadCommitSeq() === 0) {
    return {
      vaultId: options.manifest.id,
      stateHash: "",
      effectiveMaxRevealOrdinal,
      effectiveAsOf,
      evidence: [],
      hiddenOutOfHorizonCount: 0,
      rejectedAclCount: 0,
    };
  }

  const projected = options.ledger.project({
    rev: "refs/heads/main",
    maxRevealOrdinal: effectiveMaxRevealOrdinal,
    asOf: effectiveAsOf,
    scopeFilter,
  });

  const evidenceRecords: McpEvidenceRecord[] = [];
  let rejectedAclCount = 0;

  for (const rawAssertion of Object.values(projected.assertions)) {
    if (
      !matchesEvidenceFilter(
        rawAssertion,
        assertionIdFilter,
        docIdFilter,
        blockIdFilter,
      )
    ) {
      continue;
    }

    const assertionId = asString(rawAssertion.assertion_id);
    const epistemicStatus = asString(rawAssertion.epistemic_status);
    if (epistemicStatus === "retracted" || epistemicStatus === "invalidated") {
      continue;
    }

    const rawEvidence = rawAssertion.evidence as
      Record<string, unknown> | undefined;
    if (
      !isAssertionGrounded(rawEvidence, (q) => options.ledger.core.sha256Hex(q))
    ) {
      continue;
    }

    const docId = rawEvidence.doc_id;
    if (docId in projected.document_retractions) {
      continue;
    }

    const locator = options.database.getLocatorByDocId(docId);
    if (locator !== undefined && locator.status === "retracted") {
      continue;
    }

    const visibility = options.ledger.explainVisibility({
      assertionId,
      rev: "refs/heads/main",
      maxRevealOrdinal: effectiveMaxRevealOrdinal,
      asOf: effectiveAsOf,
      scopeFilter,
    });
    if (!visibility.visible) {
      continue;
    }
    if (!includeReviewFlagged && visibility.needs_review) {
      continue;
    }

    if (options.acl.allowedSourceRefIds !== undefined) {
      if (
        locator === undefined ||
        !options.acl.allowedSourceRefIds.includes(locator.sourceRefId)
      ) {
        rejectedAclCount += 1;
        continue;
      }
    }

    evidenceRecords.push({
      assertionId,
      scopeId: asString(rawAssertion.scope_id),
      subjectId: asString(rawAssertion.subject_id),
      predicate: asString(rawAssertion.predicate),
      objectRef: asString(rawAssertion.object_ref),
      epistemicStatus,
      commitId: asString(rawAssertion.commit_id),
      revealOrdinal: Number(rawAssertion.reveal_ordinal ?? 0),
      docId,
      sourceRefId: locator?.sourceRefId ?? null,
      relativePath: locator?.relativePath ?? null,
      blockId:
        typeof rawEvidence.block_id === "string" ? rawEvidence.block_id : null,
      charStart: rawEvidence.char_start,
      charEnd: rawEvidence.char_end,
      quote: rawEvidence.quote,
      quoteSha256: rawEvidence.quote_sha256,
      effectiveFrom:
        typeof rawAssertion.effective_from === "string"
          ? rawAssertion.effective_from
          : null,
      effectiveTo:
        typeof rawAssertion.effective_to === "string"
          ? rawAssertion.effective_to
          : null,
      needsReview: visibility.needs_review,
    });
  }

  evidenceRecords.sort((a, b) => {
    if (a.revealOrdinal !== b.revealOrdinal) {
      return b.revealOrdinal - a.revealOrdinal;
    }
    return compareStrings(a.assertionId, b.assertionId);
  });

  let hiddenOutOfHorizonCount = 0;
  if (effectiveMaxRevealOrdinal !== null || effectiveAsOf !== null) {
    const headProjected = options.ledger.project({
      rev: "refs/heads/main",
      scopeFilter,
    });
    for (const rawAssertion of Object.values(headProjected.assertions)) {
      if (
        !matchesEvidenceFilter(
          rawAssertion,
          assertionIdFilter,
          docIdFilter,
          blockIdFilter,
        )
      ) {
        continue;
      }
      const assertionId = asString(rawAssertion.assertion_id);
      if (assertionId in projected.assertions) {
        continue;
      }
      const epistemicStatus = asString(rawAssertion.epistemic_status);
      if (
        epistemicStatus === "retracted" ||
        epistemicStatus === "invalidated"
      ) {
        continue;
      }
      const rawEvidence = rawAssertion.evidence as
        Record<string, unknown> | undefined;
      if (
        !isAssertionGrounded(rawEvidence, (q) =>
          options.ledger.core.sha256Hex(q),
        )
      ) {
        continue;
      }
      const docId = rawEvidence.doc_id;
      if (docId in headProjected.document_retractions) {
        continue;
      }
      const locator = options.database.getLocatorByDocId(docId);
      if (locator !== undefined && locator.status === "retracted") {
        continue;
      }
      if (
        options.acl.allowedSourceRefIds !== undefined &&
        (locator === undefined ||
          !options.acl.allowedSourceRefIds.includes(locator.sourceRefId))
      ) {
        continue;
      }
      hiddenOutOfHorizonCount += 1;
    }
  }

  return {
    vaultId: options.manifest.id,
    stateHash: projected.state_hash,
    effectiveMaxRevealOrdinal,
    effectiveAsOf,
    evidence: evidenceRecords,
    hiddenOutOfHorizonCount,
    rejectedAclCount,
  };
}

/**
 * Executes `kvcs_propose_assertion`: verifies `vault:write` capability,
 * `acl.allowProposals === true`, active document & SourceRef ACL ownership, and
 * K-5 ground-truth span + SHA-256 verification against `source_chunks` without
 * directly mutating `vault.sqlite` or source files.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Proposed assertion payload with K-5 grounding coordinates.
 * @returns Staging or host-review decision returned by `options.onProposal`.
 * @throws {KveriaMcpError} On capability denial, invalid offsets, missing doc/chunk, or K-5 mismatch.
 */
export async function executeKvcsProposeAssertion(
  options: KveriaMcpServerOptions,
  input: McpProposeAssertionInput,
): Promise<McpProposalDecision> {
  assertMcpCapability(
    options.acl,
    "vault:write",
    undefined,
    options.manifest.id,
  );

  if (options.acl.allowProposals !== true) {
    throw new KveriaMcpError(
      "CAPABILITY_DENIED",
      "Assertion proposals are disabled by Vault ACL (allowProposals must be true).",
    );
  }

  const scopeId =
    input.scopeId !== undefined && input.scopeId.trim().length > 0
      ? input.scopeId.trim()
      : "scope:main";
  const subjectId = input.subjectId.trim();
  const predicate = input.predicate.trim();
  const objectRef = input.objectRef.trim();
  const docId = input.docId.trim();
  const blockId = input.blockId.trim();

  if (
    subjectId.length === 0 ||
    predicate.length === 0 ||
    objectRef.length === 0 ||
    docId.length === 0 ||
    blockId.length === 0
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "subjectId, predicate, objectRef, docId, and blockId must be non-empty strings.",
    );
  }

  if (
    !Number.isInteger(input.charStart) ||
    input.charStart < 0 ||
    !Number.isInteger(input.charEnd) ||
    input.charEnd <= input.charStart
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Invalid character span [${String(input.charStart)}, ${String(input.charEnd)}).`,
    );
  }

  if (input.quote.length === 0) {
    throw new KveriaMcpError(
      "GROUNDING_FAILED",
      "Proposed assertion quote must be non-empty.",
    );
  }

  const normalizedQuoteSha256 = input.quoteSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normalizedQuoteSha256)) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "quoteSha256 must be a 64-character hexadecimal SHA-256 digest.",
    );
  }

  const computedHash = computeQuoteHash(input.quote);
  if (computedHash !== normalizedQuoteSha256) {
    throw new KveriaMcpError(
      "GROUNDING_FAILED",
      `K-5 quote SHA-256 mismatch: expected ${computedHash}, received ${normalizedQuoteSha256}.`,
    );
  }

  if (
    input.effectiveFrom !== undefined &&
    input.effectiveFrom !== null &&
    !isValidCalendarDate(input.effectiveFrom)
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Invalid effectiveFrom date "${input.effectiveFrom}". Expected YYYY-MM-DD.`,
    );
  }

  if (
    input.effectiveTo !== undefined &&
    input.effectiveTo !== null &&
    !isValidCalendarDate(input.effectiveTo)
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Invalid effectiveTo date "${input.effectiveTo}". Expected YYYY-MM-DD.`,
    );
  }

  const locator = options.database.getLocatorByDocId(docId);
  if (locator === undefined || locator.status === "retracted") {
    throw new KveriaMcpError(
      "NOT_FOUND",
      `Active document locator not found for docId "${docId}".`,
    );
  }

  assertMcpCapability(
    options.acl,
    "vault:write",
    locator.sourceRefId,
    options.manifest.id,
  );

  const owningSource = options.manifest.sources.find(
    (src) => src.id === locator.sourceRefId,
  );
  if (owningSource !== undefined) {
    try {
      assertSourceRefWritable(owningSource, "kvcs_propose_assertion");
    } catch (error: unknown) {
      if (
        error instanceof VaultTargetError &&
        error.code === "SOURCE_READ_ONLY"
      ) {
        throw new KveriaMcpError("SOURCE_READ_ONLY", error.message, {
          sourceRefId: owningSource.id,
        });
      }
      throw error;
    }
  }

  const chunkRow = options.database.adapter
    .prepare<SourceChunkRow>(
      `SELECT chunk_id, doc_id, start_offset, end_offset, quote_sha256, content
       FROM source_chunks
       WHERE doc_id = ? AND chunk_id = ?`,
    )
    .get(docId, blockId);

  if (chunkRow === undefined) {
    throw new KveriaMcpError(
      "GROUNDING_FAILED",
      `Chunk "${blockId}" not found for document "${docId}" in vault database.`,
    );
  }

  const chunkStart = Number(chunkRow.start_offset);
  const chunkEnd = Number(chunkRow.end_offset);
  const chunkContent = String(chunkRow.content);

  let actualSlice: string;
  if (input.charStart >= chunkStart && input.charEnd <= chunkEnd) {
    const localStart = input.charStart - chunkStart;
    const localEnd = input.charEnd - chunkStart;
    actualSlice = chunkContent.slice(localStart, localEnd);
  } else if (input.charStart >= 0 && input.charEnd <= chunkContent.length) {
    actualSlice = chunkContent.slice(input.charStart, input.charEnd);
  } else {
    throw new KveriaMcpError(
      "GROUNDING_FAILED",
      `Proposed span [${input.charStart}, ${input.charEnd}) is outside chunk "${blockId}" bounds [${chunkStart}, ${chunkEnd}).`,
    );
  }

  if (actualSlice !== input.quote) {
    throw new KveriaMcpError(
      "GROUNDING_FAILED",
      `Proposed quote does not match actual chunk text at [${input.charStart}, ${input.charEnd}) in "${blockId}".`,
    );
  }

  const proposalId = `prop:${randomUUID()}`;
  const proposal: McpAssertionProposal = {
    proposalId,
    vaultId: options.manifest.id,
    clientId: options.acl.clientId,
    scopeId,
    subjectId,
    predicate,
    objectRef,
    docId,
    sourceRefId: locator.sourceRefId,
    blockId,
    charStart: input.charStart,
    charEnd: input.charEnd,
    quote: input.quote,
    quoteSha256: normalizedQuoteSha256,
    ...(input.effectiveFrom !== undefined
      ? { effectiveFrom: input.effectiveFrom }
      : {}),
    ...(input.effectiveTo !== undefined
      ? { effectiveTo: input.effectiveTo }
      : {}),
    ...(input.rationale !== undefined ? { rationale: input.rationale } : {}),
    createdAt: new Date().toISOString(),
  };

  if (options.onProposal !== undefined) {
    const hostDecision = await options.onProposal(proposal);
    return {
      ...hostDecision,
      verifiedGroundTruth: true,
      vaultId: options.manifest.id,
      docId,
      blockId,
      charStart: input.charStart,
      charEnd: input.charEnd,
      quoteSha256: normalizedQuoteSha256,
    };
  }

  return {
    status: "staged",
    proposalId,
    verifiedGroundTruth: true,
    vaultId: options.manifest.id,
    docId,
    blockId,
    charStart: input.charStart,
    charEnd: input.charEnd,
    quoteSha256: normalizedQuoteSha256,
  };
}

/**
 * Executes `vault_read_span`: reads an exact UTF-8 byte-bounded slice from a
 * file inside an allowed `SourceRef` root after enforcing traversal, sensitive
 * pattern, and `realpathSync` symlink-confinement checks.
 *
 * Complexity: Time `O(B)` where `B <= min(byteEnd, totalBytes)` and Space
 * `O(B)`. Past-EOF queries stream the file in bounded chunks with `O(1)` extra
 * space to compute the UTF-16 character offset.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Target `sourceRefId`, `relativePath`, `byteOffset`, and `maxBytes`.
 * @returns UTF-8 text slice with character offsets, byte bounds, total bytes, and SHA-256 digest.
 * @throws {KveriaMcpError} On capability denial, scope violation, traversal, symlink escape, or sensitive paths.
 */
export function executeVaultReadSpan(
  options: KveriaMcpServerOptions,
  input: McpReadSpanInput,
): McpReadSpanResult {
  const sourceRefId = input.sourceRefId.trim();
  if (sourceRefId.length === 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "sourceRefId must be a non-empty string.",
    );
  }

  assertMcpCapability(
    options.acl,
    "vault:read",
    sourceRefId,
    options.manifest.id,
  );

  const sourceRef = options.manifest.sources.find(
    (src) => src.id === sourceRefId,
  );
  if (sourceRef === undefined) {
    throw new KveriaMcpError(
      "NOT_FOUND",
      `SourceRef "${sourceRefId}" is not declared in Vault "${options.manifest.id}".`,
    );
  }

  const segments = validateRelativeSpanPath(input.relativePath);
  const requestedOffset = input.byteOffset ?? 0;
  if (!Number.isInteger(requestedOffset) || requestedOffset < 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `byteOffset must be a non-negative integer; received ${String(requestedOffset)}.`,
    );
  }

  const aclMaxSpan = options.acl.maxSpanBytes;
  if (
    aclMaxSpan !== undefined &&
    (!Number.isInteger(aclMaxSpan) || aclMaxSpan <= 0)
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `ACL maxSpanBytes must be a positive integer; received ${String(aclMaxSpan)}.`,
    );
  }
  const hardMaxBytes = Math.min(
    aclMaxSpan ?? MAX_MCP_SPAN_BYTES,
    MAX_MCP_SPAN_BYTES,
  );

  if (
    input.maxBytes !== undefined &&
    (!Number.isInteger(input.maxBytes) || input.maxBytes <= 0)
  ) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `maxBytes must be a positive integer; received ${String(input.maxBytes)}.`,
    );
  }
  const effectiveMaxBytes = Math.min(
    input.maxBytes ?? hardMaxBytes,
    hardMaxBytes,
  );

  let resolvedRoot: string;
  if (options.rootResolver !== undefined) {
    resolvedRoot = options.rootResolver(sourceRef.rootUri);
  } else {
    const mount = resolveVaultSourceMount(
      sourceRef,
      options.manifest.id,
      options.vaultDir,
      { env: options.env },
    );
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      throw new KveriaMcpError(
        "NOT_FOUND",
        `SourceRef "${sourceRefId}" root directory is ${mount.state === "offline_on_device" ? "offline on this device" : "offline or missing"}.`,
      );
    }
    resolvedRoot = mount.resolvedPath;
  }

  if (!existsSync(resolvedRoot) || !statSync(resolvedRoot).isDirectory()) {
    throw new KveriaMcpError(
      "NOT_FOUND",
      `SourceRef "${sourceRefId}" root directory is offline or missing.`,
    );
  }

  const realRoot = realpathSync(resolvedRoot);
  const candidatePath = resolve(realRoot, ...segments);
  if (!isInsideRealRoot(realRoot, candidatePath)) {
    throw new KveriaMcpError(
      "PATH_TRAVERSAL",
      `Resolved candidate path escapes SourceRef "${sourceRefId}" root.`,
    );
  }

  if (!existsSync(candidatePath)) {
    throw new KveriaMcpError(
      "NOT_FOUND",
      `File not found inside SourceRef "${sourceRefId}": ${segments.join("/")}`,
    );
  }

  const realTarget = realpathSync(candidatePath);
  if (!isInsideRealRoot(realRoot, realTarget)) {
    throw new KveriaMcpError(
      "SYMLINK_ESCAPE",
      `Resolved symlink target escapes SourceRef "${sourceRefId}" root.`,
    );
  }

  const realRelative = relative(realRoot, realTarget);
  const realSegments = realRelative.split(sep);
  for (const segment of realSegments) {
    if (isSensitivePathSegment(segment)) {
      throw new KveriaMcpError(
        "SENSITIVE_PATH",
        `Resolved target contains sensitive path segment "${segment}".`,
      );
    }
  }

  const dbFilename = options.database.filename;
  if (dbFilename !== ":memory:" && existsSync(dbFilename)) {
    const realDbPath = realpathSync(dbFilename);
    if (realTarget === realDbPath || realTarget.startsWith(realDbPath)) {
      throw new KveriaMcpError(
        "SENSITIVE_PATH",
        "Direct reads of the Vault SQLite ledger file are forbidden.",
      );
    }
  }

  const preStat = statSync(realTarget);
  if (!preStat.isFile()) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Target path is not a regular file: ${segments.join("/")}`,
    );
  }

  const fd = openSync(
    realTarget,
    fsConstants.O_RDONLY | fsConstants.O_NONBLOCK,
  );
  try {
    const fileStat = fstatSync(fd);
    if (!fileStat.isFile()) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `Target path is not a regular file: ${segments.join("/")}`,
      );
    }

    const totalBytes = fileStat.size;
    if (totalBytes === 0 || requestedOffset >= totalBytes) {
      let charStart = 0;
      if (totalBytes > 0 && requestedOffset >= totalBytes) {
        charStart = countBoundedPrefixUtf16Length(fd, totalBytes);
      }
      return {
        vaultId: options.manifest.id,
        sourceRefId,
        relativePath: segments.join("/"),
        text: "",
        charStart,
        charEnd: charStart,
        byteStart: totalBytes,
        byteEnd: totalBytes,
        totalBytes,
        quoteSha256: computeQuoteHash(""),
      };
    }

    const rawEnd = Math.min(requestedOffset + effectiveMaxBytes, totalBytes);
    const hasMoreTrailingBytes = rawEnd < totalBytes;
    const actualBuf = readExactBoundedPrefix(fd, rawEnd);
    const byteStart = alignUtf8StartBoundary(actualBuf, requestedOffset);
    const byteEnd = alignUtf8EndBoundary(
      actualBuf,
      byteStart,
      actualBuf.length,
      hasMoreTrailingBytes,
    );
    const completePrefixEnd = alignUtf8EndBoundary(
      actualBuf,
      0,
      byteStart,
      hasMoreTrailingBytes,
    );
    const charStart =
      completePrefixEnd === 0
        ? 0
        : actualBuf.subarray(0, completePrefixEnd).toString("utf8").length;
    const text = actualBuf.subarray(byteStart, byteEnd).toString("utf8");
    const charEnd = charStart + text.length;

    return {
      vaultId: options.manifest.id,
      sourceRefId,
      relativePath: segments.join("/"),
      text,
      charStart,
      charEnd,
      byteStart,
      byteEnd,
      totalBytes,
      quoteSha256: computeQuoteHash(text),
    };
  } finally {
    closeSync(fd);
  }
}

const DEFAULT_MCP_GREP_MATCHES = 100;
const MAX_MCP_GREP_MATCHES = 500;
const DEFAULT_MCP_FUZZY_RESULTS = 50;
const MAX_MCP_FUZZY_RESULTS = 200;

function validateOptionalScopedSourceId(
  options: KveriaMcpServerOptions,
  rawSourceId: string | undefined,
): string | undefined {
  if (rawSourceId === undefined) {
    assertMcpCapability(
      options.acl,
      "vault:read",
      undefined,
      options.manifest.id,
    );
    return undefined;
  }

  const trimmed = rawSourceId.trim();
  if (trimmed.length === 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "sourceId must be a non-empty string when provided.",
    );
  }

  assertMcpCapability(options.acl, "vault:read", trimmed, options.manifest.id);

  const sourceExists = options.manifest.sources.some(
    (src) => src.id === trimmed,
  );
  if (!sourceExists) {
    throw new KveriaMcpError(
      "NOT_FOUND",
      `SourceRef "${trimmed}" is not declared in Vault "${options.manifest.id}".`,
    );
  }
  return trimmed;
}

function assertVaultPathMatchesBoundVault(
  options: KveriaMcpServerOptions,
  rawVaultPath: string | undefined,
): void {
  if (rawVaultPath === undefined) {
    return;
  }
  const trimmed = rawVaultPath.trim();
  if (trimmed.length === 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "vaultPath must be a non-empty string when provided.",
    );
  }
  if (trimmed === options.manifest.id) {
    return;
  }
  const resolvedVaultDir = resolve(options.vaultDir);
  const resolvedCandidate = resolve(trimmed);
  const expectedManifest = resolve(
    resolvedVaultDir,
    `${options.manifest.id}.vault.jsonc`,
  );
  if (
    resolvedCandidate !== resolvedVaultDir &&
    resolvedCandidate !== expectedManifest
  ) {
    throw new KveriaMcpError(
      "SCOPE_FORBIDDEN",
      `Requested vaultPath "${trimmed}" is outside the bound Vault "${options.manifest.id}" scope.`,
    );
  }
}

/**
 * Executes `vault_grep`: enforces `vault:read` capability and
 * `allowedSourceRefIds` ACL confinement, validates literal/regex patterns
 * against ReDoS limits, and searches confined non-binary text files on disk.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Search pattern, optional `vaultPath`, `mode`, `caseSensitive`, `sourceId`, and `maxMatches`.
 * @returns Deterministically sorted lexical/regex matches and scan counters.
 * @throws {KveriaMcpError} On capability denial, scope violation, or invalid/unsafe patterns.
 */
export function executeVaultGrep(
  options: KveriaMcpServerOptions,
  input: McpVaultGrepInput,
): McpVaultGrepResult {
  const sourceId = validateOptionalScopedSourceId(options, input.sourceId);
  assertVaultPathMatchesBoundVault(options, input.vaultPath);

  if (typeof input.pattern !== "string" || input.pattern.length === 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "pattern must be a non-empty string.",
    );
  }

  const mode = input.mode ?? "literal";
  if (mode !== "literal" && mode !== "regex") {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `Unsupported grep mode "${String(mode)}". Expected "literal" or "regex".`,
    );
  }

  if (mode === "regex") {
    try {
      validateSafeRegexPattern(input.pattern);
      new RegExp(input.pattern, input.caseSensitive ? "g" : "gi");
    } catch (error: unknown) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        error instanceof Error ? error.message : String(error),
        undefined,
        { cause: error },
      );
    }
  }

  const rawMax = input.maxMatches ?? DEFAULT_MCP_GREP_MATCHES;
  if (!Number.isInteger(rawMax) || rawMax <= 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `maxMatches must be a positive integer; received ${String(rawMax)}.`,
    );
  }
  const effectiveMax = Math.min(rawMax, MAX_MCP_GREP_MATCHES);
  const caseSensitive = input.caseSensitive ?? false;
  const wholeWord = input.wholeWord ?? false;

  const result = grepVaultSources({
    manifest: options.manifest,
    pattern: input.pattern,
    mode,
    caseSensitive,
    wholeWord,
    sourceId,
    ...(input.includeGlobs !== undefined
      ? { includeGlobs: input.includeGlobs }
      : {}),
    ...(input.excludeGlobs !== undefined
      ? { excludeGlobs: input.excludeGlobs }
      : {}),
    allowedSourceRefIds: options.acl.allowedSourceRefIds,
    maxMatches: effectiveMax,
    env: options.env,
    vaultBaseDir: options.vaultDir,
    rootResolver: options.rootResolver,
  });

  return {
    vaultId: options.manifest.id,
    pattern: input.pattern,
    mode,
    caseSensitive,
    ...result,
  };
}

/**
 * Executes `vault_fuzzy_find`: enforces `vault:read` capability and
 * `allowedSourceRefIds` ACL confinement, then ranks confined Vault file paths
 * using `fzf` extended matching.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Fuzzy query, optional `sourceId` filter, and `maxResults`.
 * @returns Ranked fuzzy file matches with codepoint highlight indices.
 * @throws {KveriaMcpError} On capability denial, scope violation, or invalid bounds.
 */
export function executeVaultFuzzyFind(
  options: KveriaMcpServerOptions,
  input: McpVaultFuzzyFindInput,
): McpVaultFuzzyFindResult {
  const sourceId = validateOptionalScopedSourceId(options, input.sourceId);

  if (typeof input.query !== "string") {
    throw new KveriaMcpError("INVALID_ARGUMENT", "query must be a string.");
  }

  const rawMax = input.maxResults ?? DEFAULT_MCP_FUZZY_RESULTS;
  if (!Number.isInteger(rawMax) || rawMax <= 0) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `maxResults must be a positive integer; received ${String(rawMax)}.`,
    );
  }
  const effectiveMax = Math.min(rawMax, MAX_MCP_FUZZY_RESULTS);

  const result = fuzzyFindVaultFiles({
    manifest: options.manifest,
    query: input.query,
    sourceId,
    allowedSourceRefIds: options.acl.allowedSourceRefIds,
    maxResults: effectiveMax,
    env: options.env,
    vaultBaseDir: options.vaultDir,
    rootResolver: options.rootResolver,
  });

  return {
    vaultId: options.manifest.id,
    query: input.query,
    ...result,
  };
}

function mapVaultTargetErrorToMcp(error: unknown): KveriaMcpError {
  if (error instanceof KveriaMcpError) {
    return error;
  }
  if (error instanceof VaultTargetError) {
    if (error.code === "SOURCE_READ_ONLY") {
      return new KveriaMcpError("SOURCE_READ_ONLY", error.message, {
        sourceRefId: error.sourceRefId,
      });
    }
    if (error.code === "SOURCE_NOT_FOUND" || error.code === "SOURCE_OFFLINE") {
      return new KveriaMcpError("NOT_FOUND", error.message, {
        sourceRefId: error.sourceRefId,
      });
    }
    if (error.code === "VAULT_SCOPE_VIOLATION") {
      return new KveriaMcpError("PATH_TRAVERSAL", error.message, {
        sourceRefId: error.sourceRefId,
      });
    }
    return new KveriaMcpError("INVALID_ARGUMENT", error.message, {
      sourceRefId: error.sourceRefId,
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new KveriaMcpError("INTERNAL_ERROR", message);
}

/**
 * Executes `vault_create_note`: enforces `vault:write` capability,
 * `allowedSourceRefIds` ACL confinement, `SourceRef.access === "read-only"`
 * write-protection, shared `@kveria/core` target resolution, symlink
 * confinement, case-collision protection, and glob visibility warnings.
 *
 * @param options Active MCP server Vault, database, ledger, and ACL options.
 * @param input Target specification, filename, content, and placement flags.
 * @returns Created note path, resolved `SourceRef.id`, and glob visibility info.
 * @throws {KveriaMcpError} On `SOURCE_READ_ONLY`, `CAPABILITY_DENIED`, `SCOPE_FORBIDDEN`, `PATH_TRAVERSAL`, or collision.
 */
export function executeVaultCreateNote(
  options: KveriaMcpServerOptions,
  input: McpVaultCreateNoteInput,
): McpVaultCreateNoteResult {
  assertMcpCapability(
    options.acl,
    "vault:write",
    input.sourceRefId,
    options.manifest.id,
  );

  let target;
  let desiredName: string;
  try {
    target = resolveVaultCreationTarget({
      manifest: options.manifest,
      vaultBaseDir: options.vaultDir,
      env: options.env,
      parentDir: input.parentDir,
      sourceRefId: input.sourceRefId,
      activePath: input.activePath,
      activeSourceRefId: input.activeSourceRefId,
      viewKind: input.viewKind,
      placement: input.placement,
    });

    assertMcpCapability(
      options.acl,
      "vault:write",
      target.sourceRefId,
      options.manifest.id,
    );
    assertSourceRefWritable(target.sourceRef, "vault_create_note");

    const normalizedRaw =
      input.genericFile === true
        ? input.fileName
        : /\.(md|markdown|txt)$/i.test(input.fileName)
          ? input.fileName
          : `${input.fileName}.md`;
    desiredName = validateSafeVaultSegmentName(normalizedRaw, "fileName");
  } catch (error: unknown) {
    throw mapVaultTargetErrorToMcp(error);
  }

  if (isSensitivePathSegment(desiredName)) {
    throw new KveriaMcpError(
      "SENSITIVE_PATH",
      `Creating sensitive file "${desiredName}" is forbidden.`,
    );
  }

  let finalName = desiredName;
  if (input.autoRenameOnCollision === true && input.overwrite !== true) {
    try {
      finalName = allocateNonCollidingFileName({
        targetDir: target.dirPath,
        desiredName,
        relativeDir: target.relativeDir,
        sourceRefId: target.sourceRefId,
      }).fileName;
    } catch (error: unknown) {
      throw mapVaultTargetErrorToMcp(error);
    }
  }

  const realRoot = realpathSync(target.canonicalRoot);
  if (!existsSync(target.dirPath)) {
    throw new KveriaMcpError(
      "NOT_FOUND",
      `Target directory does not exist on disk: ${target.dirPath}`,
    );
  }
  const dirStat = lstatSync(target.dirPath);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new KveriaMcpError(
      "SYMLINK_ESCAPE",
      `Target directory must be a non-symlink directory: ${target.dirPath}`,
    );
  }
  const realDir = realpathSync(target.dirPath);
  if (realDir !== realRoot && !isInsideRealRoot(realRoot, realDir)) {
    throw new KveriaMcpError(
      "SYMLINK_ESCAPE",
      `Target directory escapes SourceRef "${target.sourceRefId}" root.`,
    );
  }

  const targetFilePath = join(realDir, finalName);
  const relPosix = relative(realRoot, targetFilePath)
    .replace(/\\/g, "/")
    .normalize("NFC");

  if (existsSync(targetFilePath)) {
    const existingStat = lstatSync(targetFilePath);
    if (existingStat.isSymbolicLink()) {
      throw new KveriaMcpError(
        "SYMLINK_ESCAPE",
        `Target file is a symbolic link and cannot be overwritten: ${relPosix}`,
      );
    }
    if (input.overwrite !== true) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `File already exists: ${relPosix}`,
      );
    }
  } else {
    const siblings = readdirSync(realDir).map((entry) =>
      target.relativeDir.length === 0
        ? entry
        : `${target.relativeDir}/${entry}`,
    );
    const collision = checkCaseOnlyPathCollision(
      relPosix,
      siblings,
      target.sourceRefId,
    );
    if (collision !== undefined) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `Case-only filename collision in "${target.sourceRefId}": ${collision.collidingPaths.join(" vs ")}`,
      );
    }
  }

  const isMdOrTxt = /\.(md|markdown|txt)$/i.test(finalName);
  const title = finalName.replace(/\.(md|markdown|txt)$/i, "");
  const content = input.content ?? (isMdOrTxt ? `# ${title}\n\n` : "");
  const visibility = checkCreatedPathGlobVisibility(target.sourceRef, relPosix);

  const tempPath = `${targetFilePath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(tempPath, content, "utf8");
    renameSync(tempPath, targetFilePath);
  } catch (error: unknown) {
    rmSync(tempPath, { force: true });
    throw error;
  }

  return {
    vaultId: options.manifest.id,
    sourceRefId: target.sourceRefId,
    filePath: targetFilePath,
    relativePath: relPosix,
    hiddenByGlob: visibility.hiddenByGlob,
    ...(visibility.warningMessage !== undefined
      ? { globWarning: visibility.warningMessage }
      : {}),
    fellBackToDefault: target.fellBackToDefault,
  };
}
