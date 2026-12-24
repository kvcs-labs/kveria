import { lookup } from "node:dns/promises";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { isIP } from "node:net";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  computeQuoteHash,
  getSourceRefAccess,
  resolveVaultStoragePaths,
  ThreeZoneInvariantError,
  truncateUtf8OnCharBoundary,
  type AgentToolDefinition,
  type CapabilityAccessDecision,
  type EnvMap,
  type EvidenceCard,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import { grepVaultSources, runKvcsQcceQuery } from "@kveria/retrieval";
import {
  assertSourceRefWritable,
  normalizeSha256Hex,
  openKvcsVaultLedger,
  openVaultDatabase,
  resolveVaultCreationTarget,
  resolveVaultMounts,
  VaultTargetError,
} from "@kveria/storage";
import {
  PromptRevisionError,
  type PromptRevisionManager,
} from "../agent/index.ts";
import { writeFileAtomicallyClean } from "./fs-helpers.ts";
import { redactTextK10 } from "./k10-redaction.ts";
import type {
  ActiveVaultDescriptor,
  AgentExternalFetchExecutor,
  AgentProcessSpawnExecutor,
  AgentPtyManagerLike,
  VaultPathResolverLike,
} from "./types.ts";
import type { AgentFetchFn } from "../agent/index.ts";

/** Canonical Vault SourceRef root paired with resolved realpath boundary. */
export interface ScopedVaultRoot {
  readonly sourceRef: SourceRef;
  readonly rawDir: string;
  readonly canonicalRoot: string;
}

function lstatIfPresent(targetPath: string): Stats | undefined {
  try {
    return lstatSync(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function hasSymlinkBetween(rootDir: string, targetPath: string): boolean {
  const rel = relative(rootDir, targetPath);
  if (rel.length === 0) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((s) => s.length > 0);
  let cursor = rootDir;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    const stat = lstatIfPresent(cursor);
    if (stat === undefined) {
      continue;
    }
    if (stat.isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

function isInsideCanonicalRoot(
  candidatePath: string,
  canonicalRoot: string,
  allowEqual: boolean,
): boolean {
  if (allowEqual && candidatePath === canonicalRoot) {
    return true;
  }
  return candidatePath.startsWith(`${canonicalRoot}${sep}`);
}

/**
 * Resolves base directory and canonicalized readable/writable `SourceRef` roots
 * for an active Vault without following symlinks outside roots.
 *
 * @param manifest Active Vault manifest.
 * @param manifestPath Explicit manifest path on disk, or `null`.
 * @param store Optional Vault manifest path resolver.
 * @param env Environment variable dictionary.
 * @returns Resolved `vaultBaseDir` and canonical `ScopedVaultRoot` array.
 */
export function resolveVaultScopedRoots(
  manifest: VaultManifest,
  manifestPath: string | null,
  store: VaultPathResolverLike | undefined,
  env: EnvMap,
): {
  readonly vaultBaseDir: string;
  readonly roots: readonly ScopedVaultRoot[];
} {
  const vaultBaseDir =
    manifestPath !== null
      ? dirname(manifestPath)
      : store !== undefined
        ? dirname(store.resolveVaultManifestPath(manifest.id))
        : process.cwd();
  const mountReport = resolveVaultMounts({
    manifest,
    vaultBaseDir,
    env,
  });
  const sourceById = new Map(manifest.sources.map((src) => [src.id, src]));
  const roots: ScopedVaultRoot[] = [];
  for (const mount of mountReport.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const src = sourceById.get(mount.sourceRefId);
    if (src === undefined) {
      continue;
    }
    const stat = lstatIfPresent(mount.resolvedPath);
    if (stat === undefined || stat.isSymbolicLink() || !stat.isDirectory()) {
      continue;
    }
    roots.push({
      sourceRef: src,
      rawDir: mount.resolvedPath,
      canonicalRoot: realpathSync(mount.resolvedPath),
    });
  }
  return { vaultBaseDir, roots };
}

/**
 * Collects writable `SourceRef` IDs touched during an ACP run from its resolved
 * `cwd` and any `toolCalls[].locations` entries. Falls back to all writable
 * sources in the Vault when a tool reports a location outside `resolvedCwd`
 * so multi-source edits reconcile with zero lag.
 *
 * @param params Scoped Vault inputs and ACP run outputs.
 * @returns Deduplicated writable `SourceRef` IDs to reconcile.
 */
export function collectTouchedWritableSourceIds(params: {
  readonly manifest: VaultManifest;
  readonly manifestPath: string | null;
  readonly store: VaultPathResolverLike | undefined;
  readonly env: EnvMap;
  readonly resolvedCwd: {
    readonly cwd: string;
    readonly sourceRefId: string | null;
  };
  readonly toolCalls: readonly {
    readonly locations?: readonly string[];
  }[];
}): string[] {
  const touchedIds = new Set<string>();
  if (params.resolvedCwd.sourceRefId !== null) {
    touchedIds.add(params.resolvedCwd.sourceRefId);
  }
  const { roots } = resolveVaultScopedRoots(
    params.manifest,
    params.manifestPath,
    params.store,
    params.env,
  );
  const writableRoots = roots
    .filter((root) => getSourceRefAccess(root.sourceRef) === "read-write")
    .sort((a, b) => b.canonicalRoot.length - a.canonicalRoot.length);
  if (writableRoots.length === 0) {
    return [];
  }

  let realCwd = params.resolvedCwd.cwd;
  const cwdStat = lstatIfPresent(params.resolvedCwd.cwd);
  if (cwdStat !== undefined && !cwdStat.isSymbolicLink()) {
    try {
      realCwd = realpathSync(params.resolvedCwd.cwd);
    } catch {
      realCwd = params.resolvedCwd.cwd;
    }
  }

  const resolveCandidateCanonical = (candidatePath: string): string => {
    let cursor = candidatePath;
    const tail: string[] = [];
    let stat = lstatIfPresent(cursor);
    while (stat === undefined) {
      const parent = dirname(cursor);
      if (parent === cursor) {
        return candidatePath;
      }
      tail.unshift(relative(parent, cursor));
      cursor = parent;
      stat = lstatIfPresent(cursor);
    }
    if (stat.isSymbolicLink()) {
      return candidatePath;
    }
    try {
      const realAnc = realpathSync(cursor);
      return tail.length > 0 ? join(realAnc, ...tail) : realAnc;
    } catch {
      return candidatePath;
    }
  };

  for (const tc of params.toolCalls) {
    for (const rawLoc of tc.locations ?? []) {
      const trimmed = rawLoc.trim();
      if (trimmed.length === 0 || trimmed.includes("\0")) {
        continue;
      }
      const candidate = isAbsolute(trimmed)
        ? resolve(trimmed)
        : resolve(params.resolvedCwd.cwd, trimmed);
      const canonicalCandidate = resolveCandidateCanonical(candidate);

      let matchedWritable = false;
      for (const root of writableRoots) {
        if (
          isInsideCanonicalRoot(canonicalCandidate, root.canonicalRoot, true) ||
          isInsideCanonicalRoot(candidate, resolve(root.rawDir), true)
        ) {
          touchedIds.add(root.sourceRef.id);
          matchedWritable = true;
          break;
        }
      }

      if (
        !matchedWritable &&
        !isInsideCanonicalRoot(canonicalCandidate, realCwd, true)
      ) {
        for (const root of writableRoots) {
          touchedIds.add(root.sourceRef.id);
        }
        return [...touchedIds];
      }
    }
  }

  return [...touchedIds];
}

function validateSafeVaultPathInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new Error("Path must be a non-empty NUL-free string.");
  }
  if (trimmed.split(/[\\/]+/).includes("..")) {
    throw new Error("Path must not contain '..' traversal segments.");
  }
  return trimmed;
}

function resolveTargetInsideRoot(
  resolvedTarget: string,
  root: ScopedVaultRoot,
): {
  readonly canonicalPath: string;
  readonly root: ScopedVaultRoot;
  readonly relativePosixPath: string;
  readonly existingStat: Stats | undefined;
} {
  const existingTargetStat = lstatIfPresent(resolvedTarget);
  if (existingTargetStat !== undefined && existingTargetStat.isSymbolicLink()) {
    throw new Error("Symlink targets are forbidden inside Vault.");
  }
  if (hasSymlinkBetween(root.canonicalRoot, resolvedTarget)) {
    throw new Error("Symlink traversal detected inside Vault.");
  }

  let cursor = resolvedTarget;
  const missingSegments: string[] = [];
  let cursorStat = lstatIfPresent(cursor);
  while (cursorStat === undefined) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      throw new Error("Target path has no existing ancestor inside Vault.");
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
    cursorStat = lstatIfPresent(cursor);
  }

  if (cursorStat.isSymbolicLink()) {
    throw new Error("Symlink targets are forbidden inside Vault.");
  }
  if (missingSegments.length > 0 && !cursorStat.isDirectory()) {
    throw new Error("Target ancestor inside Vault is not a directory.");
  }

  const realAncestor = realpathSync(cursor);
  if (
    !isInsideCanonicalRoot(realAncestor, root.canonicalRoot, true) ||
    hasSymlinkBetween(root.canonicalRoot, realAncestor)
  ) {
    throw new Error(
      "Target path resides outside active Vault SourceRef scope.",
    );
  }

  const canonicalPath =
    missingSegments.length > 0
      ? join(realAncestor, ...missingSegments)
      : realAncestor;
  if (!isInsideCanonicalRoot(canonicalPath, root.canonicalRoot, false)) {
    throw new Error(
      "Target path resides outside active Vault SourceRef scope.",
    );
  }

  return {
    canonicalPath,
    root,
    relativePosixPath: relative(root.canonicalRoot, canonicalPath).replace(
      /\\/g,
      "/",
    ),
    existingStat: existingTargetStat,
  };
}

function resolveVaultReadTarget(
  rawPath: string,
  roots: readonly ScopedVaultRoot[],
  sourceRefId?: string,
):
  | {
      readonly found: true;
      readonly canonicalPath: string;
      readonly root: ScopedVaultRoot;
      readonly relativePosixPath: string;
    }
  | {
      readonly found: false;
      readonly relativePath: string;
    } {
  const trimmed = validateSafeVaultPathInput(rawPath);
  const candidateRoots =
    sourceRefId !== undefined
      ? roots.filter((r) => r.sourceRef.id === sourceRefId)
      : roots;
  if (candidateRoots.length === 0) {
    throw new Error("No matching Vault SourceRef root is available.");
  }

  if (isAbsolute(trimmed)) {
    const resolvedTarget = resolve(trimmed);
    for (const root of candidateRoots) {
      let resolved: ReturnType<typeof resolveTargetInsideRoot>;
      try {
        resolved = resolveTargetInsideRoot(resolvedTarget, root);
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.toLowerCase().includes("symlink")
        ) {
          throw err;
        }
        continue;
      }
      if (resolved.existingStat === undefined) {
        return { found: false, relativePath: resolved.relativePosixPath };
      }
      if (!resolved.existingStat.isFile()) {
        throw new Error("Target path inside Vault is not a regular file.");
      }
      return {
        found: true,
        canonicalPath: resolved.canonicalPath,
        root: resolved.root,
        relativePosixPath: resolved.relativePosixPath,
      };
    }
    throw new Error(
      "Absolute path resides outside active Vault SourceRef scope.",
    );
  }

  for (const root of candidateRoots) {
    const joined = resolve(root.canonicalRoot, trimmed);
    if (!isInsideCanonicalRoot(joined, root.canonicalRoot, false)) {
      throw new Error("Relative path escapes Vault SourceRef root.");
    }
    const resolved = resolveTargetInsideRoot(joined, root);
    if (resolved.existingStat !== undefined) {
      if (!resolved.existingStat.isFile()) {
        throw new Error("Target path inside Vault is not a regular file.");
      }
      return {
        found: true,
        canonicalPath: resolved.canonicalPath,
        root: resolved.root,
        relativePosixPath: resolved.relativePosixPath,
      };
    }
  }
  return { found: false, relativePath: trimmed };
}

function resolveVaultWriteTarget(
  rawPath: string,
  manifest: VaultManifest,
  vaultBaseDir: string,
  env: EnvMap,
  roots: readonly ScopedVaultRoot[],
  sourceRefId?: string,
): {
  readonly canonicalPath: string;
  readonly root: ScopedVaultRoot;
  readonly relativePosixPath: string;
} {
  const trimmed = validateSafeVaultPathInput(rawPath);
  const candidateRoots =
    sourceRefId !== undefined
      ? roots.filter((r) => r.sourceRef.id === sourceRefId)
      : roots;

  if (isAbsolute(trimmed)) {
    if (candidateRoots.length === 0) {
      throw new VaultTargetError(
        "SOURCE_NOT_FOUND",
        "No matching Vault SourceRef root is available.",
        sourceRefId,
      );
    }
    const resolvedTarget = resolve(trimmed);
    for (const root of candidateRoots) {
      let resolved: ReturnType<typeof resolveTargetInsideRoot>;
      try {
        resolved = resolveTargetInsideRoot(resolvedTarget, root);
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.toLowerCase().includes("symlink")
        ) {
          throw new VaultTargetError(
            "VAULT_SCOPE_VIOLATION",
            err.message,
            root.sourceRef.id,
          );
        }
        continue;
      }
      assertSourceRefWritable(root.sourceRef, resolved.relativePosixPath);
      return resolved;
    }
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      "Absolute path resides outside active Vault SourceRef scope.",
    );
  }

  const creationTarget = resolveVaultCreationTarget({
    manifest,
    vaultBaseDir,
    env,
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
  });
  const targetRoot: ScopedVaultRoot = {
    sourceRef: creationTarget.sourceRef,
    rawDir: creationTarget.dirPath,
    canonicalRoot: creationTarget.canonicalRoot,
  };
  const joined = resolve(targetRoot.canonicalRoot, trimmed);
  if (!isInsideCanonicalRoot(joined, targetRoot.canonicalRoot, false)) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      "Relative path escapes Vault SourceRef root.",
      targetRoot.sourceRef.id,
    );
  }
  const resolved = resolveTargetInsideRoot(joined, targetRoot);
  assertSourceRefWritable(targetRoot.sourceRef, resolved.relativePosixPath);
  return resolved;
}

function createCodedError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function isPrivateOrRestrictedIp(rawIp: string): boolean {
  const normalized = rawIp.trim().toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch !== null) {
      const high = Number.parseInt(hexMatch[1]!, 16);
      const low = Number.parseInt(hexMatch[2]!, 16);
      const ipv4 = `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
      return isPrivateOrRestrictedIp(ipv4);
    }
    return isPrivateOrRestrictedIp(mapped);
  }
  if (isIP(normalized) === 4) {
    const octets = normalized.split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n))) {
      return true;
    }
    const [a, b] = octets as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) {
      return true;
    }
    if (a === 169 && b === 254) {
      return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
      return true;
    }
    if (a === 192 && b === 168) {
      return true;
    }
    if (a === 100 && b >= 64 && b <= 127) {
      return true;
    }
    if (a >= 224) {
      return true;
    }
    return false;
  }
  if (isIP(normalized) === 6) {
    if (normalized === "::" || normalized === "::1") {
      return true;
    }
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) {
      return true;
    }
    if (
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true;
    }
    if (normalized.startsWith("ff")) {
      return true;
    }
    return false;
  }
  return false;
}

async function assertSafeExternalUrl(
  rawUrl: string,
  checkDnsResolution: boolean,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw createCodedError("INVALID_URL", "External fetch URL is malformed.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw createCodedError(
      "INVALID_URL",
      `Unsupported external fetch scheme "${parsed.protocol}"; only http: and https: are allowed.`,
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw createCodedError(
      "INVALID_URL",
      "External fetch URL must not contain embedded userinfo credentials.",
    );
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw createCodedError(
      "SSRF_BLOCKED",
      `External fetch blocked restricted hostname "${hostname}".`,
    );
  }
  if (isIP(hostname) !== 0 && isPrivateOrRestrictedIp(hostname)) {
    throw createCodedError(
      "SSRF_BLOCKED",
      `External fetch blocked private/restricted IP "${hostname}".`,
    );
  }
  if (checkDnsResolution && isIP(hostname) === 0) {
    let records: readonly { readonly address: string }[];
    try {
      records = await lookup(hostname, { all: true });
    } catch {
      throw createCodedError(
        "SSRF_BLOCKED",
        `External fetch failed closed because DNS resolution failed for "${hostname}".`,
      );
    }
    for (const rec of records) {
      if (isPrivateOrRestrictedIp(rec.address)) {
        throw createCodedError(
          "SSRF_BLOCKED",
          "External fetch blocked host resolving to private/restricted IP.",
        );
      }
    }
  }
  return parsed;
}

/**
 * Retrieves grounded K-5 QCCE + FTS5 `EvidenceCard` entries from the active
 * Vault's `vault.sqlite` (when reconciled on disk) without holding persistent
 * database locks.
 *
 * @param vaultId Active Vault identifier.
 * @param question User prompt or search query.
 * @param env Environment variable overrides.
 * @param nowIso Clock callback passed to SQLite/KVCS openers.
 * @param knownSecrets Known secrets for K-10 redaction.
 * @param maxCards Maximum evidence cards to return (defaults to `6`).
 * @returns Deduplicated, K-10 redacted `EvidenceCard` entries.
 */
export async function retrieveVaultFallbackEvidence(
  vaultId: string,
  question: string,
  env: EnvMap,
  nowIso: () => string,
  knownSecrets: readonly string[],
  maxCards = 6,
): Promise<readonly EvidenceCard[]> {
  const vaultStoragePaths = resolveVaultStoragePaths(vaultId, env);
  if (!existsSync(vaultStoragePaths.databaseFile)) {
    return [];
  }
  const cleanQuestion = question.trim();
  if (cleanQuestion.length === 0) {
    return [];
  }

  let vaultDb: Awaited<ReturnType<typeof openVaultDatabase>> | undefined;
  let ledger: Awaited<ReturnType<typeof openKvcsVaultLedger>> | undefined;
  try {
    vaultDb = await openVaultDatabase({
      filename: vaultStoragePaths.databaseFile,
      readonly: true,
      nowIso,
    });
    ledger = await openKvcsVaultLedger({
      repoId: vaultId,
      database: vaultDb,
      nowIso,
    });
    const qcce = runKvcsQcceQuery({
      ledger,
      database: vaultDb,
      question: cleanQuestion,
      maxCards,
    });
    const cards: EvidenceCard[] = qcce.cards.map((card) => ({
      id: card.assertionId,
      sourceId: redactTextK10(card.docId, knownSecrets),
      commitSeq: card.revealOrdinal,
      startOffset: card.charStart,
      endOffset: card.charEnd,
      quoteHash: card.quoteSha256,
      excerpt: redactTextK10(card.quote, knownSecrets),
      score: Math.max(0.1, 1 / (1 + card.hopDistance)),
      viaNeighborExpansion: card.hopDistance > 0,
    }));

    if (cards.length < maxCards) {
      const seenIds = new Set(cards.map((c) => c.id));
      const ftsHits = vaultDb.searchChunksFts(
        cleanQuestion,
        maxCards - cards.length,
      );
      for (const hit of ftsHits) {
        if (seenIds.has(hit.chunkId)) {
          continue;
        }
        seenIds.add(hit.chunkId);
        const safeText = redactTextK10(hit.content, knownSecrets);
        cards.push({
          id: hit.chunkId,
          sourceId: redactTextK10(hit.docId, knownSecrets),
          commitSeq: 0,
          startOffset: 0,
          endOffset: safeText.length,
          quoteHash: computeQuoteHash(safeText),
          excerpt: safeText,
          score: Math.abs(hit.rank),
          viaNeighborExpansion: false,
        });
      }
    }

    return cards;
  } catch {
    return [];
  } finally {
    try {
      ledger?.close();
    } finally {
      vaultDb?.close();
    }
  }
}

/** Input dependencies supplied to `buildVaultTools`. */
export interface BuildVaultToolsParams {
  readonly vault: ActiveVaultDescriptor;
  readonly revisionManager: PromptRevisionManager;
  readonly sessionCaps: ReadonlySet<string>;
  readonly sessionId: string;
  readonly env: EnvMap;
  readonly store?: VaultPathResolverLike;
  readonly nowIso: () => string;
  readonly knownSecrets: readonly string[];
  readonly checkLatticeCapability: (
    vaultId: string,
    capability: string,
    sessionCaps: ReadonlySet<string>,
  ) => CapabilityAccessDecision;
  readonly isAirGapped: () => boolean;
  readonly ptyManager?: AgentPtyManagerLike;
  readonly processSpawnExecutor?: AgentProcessSpawnExecutor;
  readonly externalFetchExecutor?: AgentExternalFetchExecutor;
  readonly fetchFn?: AgentFetchFn;
  readonly extraTools?: readonly AgentToolDefinition[];
}

/**
 * Builds the Option 3A capability-gated built-in Vault tool suite
 * (`vault_search`, `vault_read_note`, `vault_write_note`,
 * `propose_prompt_revision`, `spawn_command`, `external_fetch`).
 *
 * @param params Scoped Vault, capability lattice, and executor dependencies.
 * @returns Ordered readonly array of `AgentToolDefinition`s.
 */
export function buildVaultTools(
  params: BuildVaultToolsParams,
): readonly AgentToolDefinition[] {
  const {
    vault,
    revisionManager,
    sessionCaps,
    sessionId,
    env,
    store,
    nowIso,
    knownSecrets,
    checkLatticeCapability,
    isAirGapped,
  } = params;
  const { vaultBaseDir, roots } = resolveVaultScopedRoots(
    vault.manifest,
    vault.manifestPath,
    store,
    env,
  );

  const vaultSearchTool: AgentToolDefinition = {
    name: "vault_search",
    description:
      "Read-only search across the active Vault using literal/regex grep and FTS5/QCCE when available.",
    operationKind: "vault_read",
    capability: "vault:read",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxMatches: { type: "integer" },
      },
      required: ["query"],
    },
    async execute(args) {
      const readDecision = checkLatticeCapability(
        vault.manifest.id,
        "vault:read",
        sessionCaps,
      );
      if (readDecision.verdict !== "allow") {
        return {
          error: "CAPABILITY_DENIED",
          capability: "vault:read",
          reasonCode: readDecision.reasonCode,
        };
      }
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (query.length === 0) {
        return { error: "INVALID_QUERY" };
      }
      const maxMatches =
        typeof args.maxMatches === "number" &&
        Number.isInteger(args.maxMatches) &&
        args.maxMatches > 0
          ? Math.min(args.maxMatches, 50)
          : 20;

      const grepResult = grepVaultSources({
        manifest: vault.manifest,
        pattern: query,
        mode: "literal",
        caseSensitive: false,
        maxMatches,
        env,
        vaultBaseDir,
      });

      const safeMatches = grepResult.matches.map((m) => ({
        sourceRefId: m.sourceRefId,
        relativePath: m.relativePath,
        line: m.line,
        column: m.column,
        lineText: redactTextK10(m.lineText, knownSecrets),
      }));

      const vaultStoragePaths = resolveVaultStoragePaths(
        vault.manifest.id,
        env,
      );
      let qcceCardCount = 0;
      let qcceCards: Array<{
        readonly assertionId: string;
        readonly docId: string;
        readonly charStart: number;
        readonly charEnd: number;
        readonly quote: string;
        readonly quoteSha256: string;
      }> = [];
      if (existsSync(vaultStoragePaths.databaseFile)) {
        let vaultDb: Awaited<ReturnType<typeof openVaultDatabase>> | undefined;
        let ledger: Awaited<ReturnType<typeof openKvcsVaultLedger>> | undefined;
        try {
          vaultDb = await openVaultDatabase({
            filename: vaultStoragePaths.databaseFile,
            readonly: true,
            nowIso,
          });
          ledger = await openKvcsVaultLedger({
            repoId: vault.manifest.id,
            database: vaultDb,
            nowIso,
          });
          const qcce = runKvcsQcceQuery({
            ledger,
            database: vaultDb,
            question: query,
            maxCards: 6,
          });
          qcceCardCount = qcce.cards.length;
          qcceCards = qcce.cards.map((card) => ({
            assertionId: card.assertionId,
            docId: redactTextK10(card.docId, knownSecrets),
            charStart: card.charStart,
            charEnd: card.charEnd,
            quote: redactTextK10(card.quote, knownSecrets),
            quoteSha256: card.quoteSha256,
          }));
        } catch {
          qcceCardCount = 0;
          qcceCards = [];
        } finally {
          try {
            ledger?.close();
          } finally {
            vaultDb?.close();
          }
        }
      }

      return {
        vaultId: vault.manifest.id,
        matches: safeMatches,
        totalMatches: grepResult.totalMatches,
        qcceCardCount,
        ...(qcceCards.length > 0 ? { qcceCards } : {}),
      };
    },
  };

  const vaultReadNoteTool: AgentToolDefinition = {
    name: "vault_read_note",
    description:
      "Read-only note inspection confined strictly to active Vault SourceRefs.",
    operationKind: "vault_read",
    capability: "vault:read",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: {
        relativePath: { type: "string" },
        sourceRefId: { type: "string" },
      },
      required: ["relativePath"],
    },
    execute(args) {
      const readDecision = checkLatticeCapability(
        vault.manifest.id,
        "vault:read",
        sessionCaps,
      );
      if (readDecision.verdict !== "allow") {
        return {
          error: "CAPABILITY_DENIED",
          capability: "vault:read",
          reasonCode: readDecision.reasonCode,
        };
      }
      const rawPath =
        typeof args.relativePath === "string"
          ? args.relativePath
          : typeof args.filePath === "string"
            ? args.filePath
            : "";
      const sourceRefId =
        typeof args.sourceRefId === "string" ? args.sourceRefId : undefined;
      try {
        const target = resolveVaultReadTarget(rawPath, roots, sourceRefId);
        if (!target.found) {
          return { error: "FILE_NOT_FOUND", path: target.relativePath };
        }
        const content = readFileSync(target.canonicalPath, "utf8");
        return {
          vaultId: vault.manifest.id,
          sourceRefId: target.root.sourceRef.id,
          relativePath: target.relativePosixPath,
          content: redactTextK10(content, knownSecrets),
        };
      } catch (error) {
        return {
          error: "VAULT_SCOPE_VIOLATION",
          message: redactTextK10(
            error instanceof Error ? error.message : String(error),
            knownSecrets,
          ),
        };
      }
    },
  };

  const vaultWriteNoteTool: AgentToolDefinition = {
    name: "vault_write_note",
    description:
      "Write or update a Markdown note inside a writable active Vault SourceRef (requires approval).",
    operationKind: "vault_write",
    capability: "vault:write",
    requiresApproval: true,
    parametersSchema: {
      type: "object",
      properties: {
        relativePath: { type: "string" },
        content: { type: "string" },
        sourceRefId: { type: "string" },
      },
      required: ["relativePath", "content"],
    },
    execute(args) {
      const rawPath =
        typeof args.relativePath === "string"
          ? args.relativePath
          : typeof args.filePath === "string"
            ? args.filePath
            : "";
      const content = typeof args.content === "string" ? args.content : "";
      const sourceRefId =
        typeof args.sourceRefId === "string" ? args.sourceRefId : undefined;
      try {
        const target = resolveVaultWriteTarget(
          rawPath,
          vault.manifest,
          vaultBaseDir,
          env,
          roots,
          sourceRefId,
        );
        mkdirSync(dirname(target.canonicalPath), { recursive: true });
        writeFileAtomicallyClean(target.canonicalPath, content);
        return {
          ok: true,
          vaultId: vault.manifest.id,
          sourceRefId: target.root.sourceRef.id,
          relativePath: target.relativePosixPath,
          byteLength: Buffer.byteLength(content, "utf8"),
        };
      } catch (error) {
        const code =
          error instanceof VaultTargetError ? error.code : "VAULT_WRITE_FAILED";
        throw createCodedError(
          code,
          redactTextK10(
            error instanceof Error ? error.message : String(error),
            knownSecrets,
          ),
        );
      }
    },
  };

  const proposePromptRevisionTool: AgentToolDefinition = {
    name: "propose_prompt_revision",
    description:
      "Propose a Zone 1b policy revision via PromptRevisionManager without activating mid-task (requires approval).",
    operationKind: "prompt_proposal",
    capability: "prompt:propose",
    requiresApproval: true,
    parametersSchema: {
      type: "object",
      properties: {
        rules: { type: "array", items: { type: "string" } },
        rationale: { type: "string" },
        parentRevisionSha256: { type: ["string", "null"] },
        preferenceOnly: { type: "boolean" },
      },
      required: ["rules", "rationale"],
    },
    execute(args) {
      const rawRules = Array.isArray(args.rules)
        ? args.rules.filter((r): r is string => typeof r === "string")
        : [];
      const rationale =
        typeof args.rationale === "string" ? args.rationale : "";
      const preferenceOnly = args.preferenceOnly === true;

      const sessionPinnedSha =
        revisionManager.getSessionPinnedRevision(sessionId)?.sha256 ?? null;
      const activeSha = revisionManager.getActiveRevision()?.sha256 ?? null;
      const expectedBaseSha = sessionPinnedSha ?? activeSha;

      let parentRevisionSha256: string | null | undefined = expectedBaseSha;
      if (args.parentRevisionSha256 !== undefined) {
        if (
          args.parentRevisionSha256 !== null &&
          typeof args.parentRevisionSha256 !== "string"
        ) {
          throw new PromptRevisionError(
            "INVALID_REVISION_INPUT",
            "parentRevisionSha256 must be a 64-character hex SHA-256 string or null.",
          );
        }
        let normalizedParent: string | null = null;
        if (typeof args.parentRevisionSha256 === "string") {
          try {
            normalizedParent = normalizeSha256Hex(
              args.parentRevisionSha256,
              "parentRevisionSha256",
            );
          } catch (error) {
            throw new PromptRevisionError(
              "INVALID_REVISION_INPUT",
              error instanceof Error ? error.message : String(error),
              error,
            );
          }
        }
        if (normalizedParent !== expectedBaseSha) {
          throw new PromptRevisionError(
            "INVALID_REVISION_INPUT",
            `Stale or mismatched parentRevisionSha256: expected ${expectedBaseSha ?? "null"}.`,
          );
        }
        parentRevisionSha256 = normalizedParent;
      }

      try {
        const proposal = revisionManager.proposeRevision({
          rules: rawRules,
          rationale,
          parentRevisionSha256,
          authorKind: "agent",
          preferenceOnly,
        });
        return {
          sha256: proposal.revision.sha256,
          status: proposal.status,
          autoApproved: proposal.autoApproved,
          deduplicated: proposal.deduplicated,
          hasChanges: proposal.diff.hasChanges,
        };
      } catch (error) {
        if (error instanceof PromptRevisionError) {
          throw error;
        }
        if (error instanceof ThreeZoneInvariantError) {
          throw createCodedError("THREE_ZONE_INVARIANT", error.message);
        }
        throw createCodedError(
          "PROMPT_PROPOSAL_FAILED",
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  };

  const spawnCommandTool: AgentToolDefinition = {
    name: "spawn_command",
    description:
      "Execute a bounded subprocess command scoped to the Vault (requires approval).",
    operationKind: "process_spawn",
    capability: "process:spawn",
    requiresApproval: true,
    parametersSchema: {
      type: "object",
      properties: {
        command: { type: "string" },
        args: { type: "array", items: { type: "string" } },
      },
      required: ["command"],
    },
    async execute(args, signal) {
      const command =
        typeof args.command === "string" ? args.command.trim() : "";
      const cmdArgs = Array.isArray(args.args)
        ? args.args.filter((a): a is string => typeof a === "string")
        : [];
      const defaultCwd = roots[0]?.canonicalRoot ?? vaultBaseDir;
      if (params.processSpawnExecutor !== undefined) {
        return await params.processSpawnExecutor(
          { command, args: cmdArgs, cwd: defaultCwd },
          signal,
        );
      }
      if (params.ptyManager !== undefined) {
        const opened = await params.ptyManager.openSession({
          command,
          args: cmdArgs,
          cwd: defaultCwd,
        });
        return {
          sessionId: opened.sessionId,
          pid: opened.pid,
          command: opened.command,
        };
      }
      return {
        error: "SPAWN_EXECUTOR_UNAVAILABLE",
        command,
      };
    },
  };

  const externalFetchTool: AgentToolDefinition = {
    name: "external_fetch",
    description:
      "Issue a bounded external HTTP(S) GET request when permitted by capability policy and air-gap posture (requires approval).",
    operationKind: "external_network",
    capability: "network:outbound",
    requiresApproval: true,
    parametersSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        method: { type: "string" },
      },
      required: ["url"],
    },
    async execute(args, signal) {
      if (isAirGapped()) {
        throw createCodedError(
          "AIR_GAP_BLOCKED",
          "External network fetch is blocked while Air-Gapped mode is active.",
        );
      }
      const urlStr = typeof args.url === "string" ? args.url.trim() : "";
      const method =
        typeof args.method === "string" && args.method.trim().length > 0
          ? args.method.trim().toUpperCase()
          : "GET";
      if (method !== "GET" && method !== "HEAD") {
        throw createCodedError(
          "INVALID_ARGUMENT",
          `Unsupported external_fetch method "${method}"; only GET and HEAD are allowed.`,
        );
      }
      const useDirectFetch =
        params.externalFetchExecutor === undefined &&
        params.fetchFn !== undefined;
      const parsedUrl = await assertSafeExternalUrl(urlStr, useDirectFetch);
      if (params.externalFetchExecutor !== undefined) {
        return await params.externalFetchExecutor(
          { url: parsedUrl.toString(), method },
          signal,
        );
      }
      if (params.fetchFn !== undefined) {
        const resp = await (
          params.fetchFn as (u: string, init?: RequestInit) => Promise<Response>
        )(parsedUrl.toString(), { method, redirect: "manual", signal });
        const body = await resp.text();
        return {
          ok: resp.ok,
          status: resp.status,
          bodyPreview: redactTextK10(
            truncateUtf8OnCharBoundary(body, 2048),
            knownSecrets,
          ),
        };
      }
      throw createCodedError(
        "EXTERNAL_FETCH_UNAVAILABLE",
        "No external fetch transport is configured.",
      );
    },
  };

  const builtIns: AgentToolDefinition[] = [
    vaultSearchTool,
    vaultReadNoteTool,
    vaultWriteNoteTool,
    proposePromptRevisionTool,
    spawnCommandTool,
    externalFetchTool,
  ];
  if (params.extraTools !== undefined && params.extraTools.length > 0) {
    builtIns.push(...params.extraTools);
  }
  return builtIns;
}
