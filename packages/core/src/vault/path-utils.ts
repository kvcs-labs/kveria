/**
 * Browser-safe Vault relative path normalization, glob matching, and case-only
 * collision detection utilities. Contains zero `node:*` imports so `@kveria/core`
 * manifest and browser bundles stay completely portable.
 */

/** Standard Vault-internal relative directories stored inside `*.vault.jsonc`. */
export const DEFAULT_VAULT_INTERNAL_DIRS = {
  notes: "./notes",
  assets: "./assets",
  annotations: "./annotations",
} as const;

/** Options controlling `normalizeVaultRelativePath`. */
export interface NormalizeVaultRelativePathOptions {
  /** Whether `"."` (the Vault or Source root itself) is allowed (default `false`). */
  readonly allowRootDot?: boolean;
}

/** Input relative path entry scoped to a logical `SourceRef` root. */
export interface VaultRelativePathEntry {
  readonly sourceRefId?: string;
  readonly relativePath: string;
  readonly kind?: "file" | "directory" | "dir";
}

/** Deterministic report of paths differing only by case within one logical root/parent. */
export interface CaseOnlyPathCollision {
  readonly sourceRefId: string;
  readonly kind: "file" | "directory" | "mixed";
  readonly parentDir: string;
  readonly foldedPath: string;
  readonly collidingPaths: readonly string[];
}

const WINDOWS_DRIVE_RE = /^[A-Za-z]:(?:[\\/]|$)/;
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const WINDOWS_ILLEGAL_CHARS_RE = /[<>:"|?*]/;

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isWindowsAbsolutePath(raw: string): boolean {
  return raw.startsWith("\\\\") || WINDOWS_DRIVE_RE.test(raw);
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Checks whether `rootUri` represents a Vault-relative path (such as `./notes`,
 * `./assets`, `./annotations`, `.`, or relative subpath) rather than an
 * environment-token expression, URI scheme, or OS-absolute path.
 *
 * @param rootUri Candidate `SourceRef.rootUri` string.
 * @returns `true` if `rootUri` should be interpreted relative to `vaultBaseDir`.
 */
export function isVaultRelativeRootUri(rootUri: string): boolean {
  const trimmed = rootUri.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (
    URI_SCHEME_RE.test(trimmed) ||
    trimmed.startsWith("$") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    isWindowsAbsolutePath(trimmed)
  ) {
    return false;
  }
  return true;
}

/**
 * Normalizes a Vault-relative path to UTF-8 NFC with POSIX forward slashes (`/`),
 * rejecting absolute paths, drive letters, URI schemes, `..` traversal segments,
 * ASCII control characters, and cross-OS illegal filename characters (`< > : " | ? *`).
 *
 * Complexity: Time `O(N)`, Space `O(N)` where `N` is `rawPath.length`.
 *
 * @param rawPath Raw Vault-relative path string.
 * @param options Normalization options (`allowRootDot`).
 * @returns Normalized UTF-8 NFC POSIX relative path (for example, `"notes/daily.md"` or `"."`).
 * @throws {Error} If `rawPath` is empty, absolute, contains `..` traversal, control characters, or illegal symbols.
 */
export function normalizeVaultRelativePath(
  rawPath: string,
  options: NormalizeVaultRelativePathOptions = {},
): string {
  if (typeof rawPath !== "string") {
    throw new Error("Vault-relative path must be a string.");
  }
  if (hasControlCharsOrNul(rawPath)) {
    throw new Error(
      `Vault-relative path contains illegal control characters: ${JSON.stringify(rawPath)}`,
    );
  }

  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new Error("Vault-relative path must be non-empty.");
  }

  if (URI_SCHEME_RE.test(trimmed)) {
    throw new Error(
      `Vault-relative path must not contain a URI scheme: "${trimmed}"`,
    );
  }
  if (isWindowsAbsolutePath(trimmed)) {
    throw new Error(
      `Vault-relative path must not contain a Windows drive or UNC prefix: "${trimmed}"`,
    );
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("\\")) {
    throw new Error(`Vault-relative path must not be absolute: "${trimmed}"`);
  }

  const posixRaw = trimmed.replace(/\\/g, "/");
  const rawSegments = posixRaw.split("/");
  const normalizedSegments: string[] = [];

  for (const rawSegment of rawSegments) {
    if (rawSegment === "..") {
      throw new Error(
        `Vault-relative path contains forbidden traversal segment "..": "${rawPath}"`,
      );
    }
    if (rawSegment.length === 0 || rawSegment === ".") {
      continue;
    }
    if (WINDOWS_ILLEGAL_CHARS_RE.test(rawSegment)) {
      throw new Error(
        `Vault-relative path contains illegal character in segment "${rawSegment}": "${rawPath}"`,
      );
    }
    normalizedSegments.push(rawSegment.normalize("NFC"));
  }

  if (normalizedSegments.length === 0) {
    if (options.allowRootDot === true) {
      return ".";
    }
    throw new Error(
      `Vault-relative path must reference a child path inside the root: "${rawPath}"`,
    );
  }

  return normalizedSegments.join("/").normalize("NFC");
}

/**
 * Formats a Vault-relative path into canonical `./...` (or `.`) manifest form
 * using UTF-8 NFC and POSIX forward slashes.
 *
 * @param rawPath Raw Vault-relative directory or path.
 * @param options Normalization options (`allowRootDot`).
 * @returns Canonical `./<relative>` string (or `"."` when `allowRootDot` is true).
 * @throws {Error} If `rawPath` fails `normalizeVaultRelativePath`.
 */
export function toVaultRelativeRootUri(
  rawPath: string,
  options: NormalizeVaultRelativePathOptions = { allowRootDot: true },
): string {
  const normalized = normalizeVaultRelativePath(rawPath, options);
  return normalized === "." ? "." : `./${normalized}`;
}

/**
 * Matches a single path segment against a wildcard pattern (`*` and `?`) in
 * linear backtracking-free pointer time without `RegExp` construction.
 *
 * Complexity: Time `O(|pattern| * |text|)` worst-case, `O(|pattern| + |text|)` typical; Space `O(1)`.
 *
 * @param pattern Wildcard segment pattern (`*` and `?`).
 * @param text Candidate path segment text.
 * @returns `true` if `text` matches `pattern`.
 */
export function matchWildcardSegment(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === "?" || pattern[p] === text[t])) {
      p += 1;
      t += 1;
    } else if (p < pattern.length && pattern[p] === "*") {
      starIdx = p;
      matchIdx = t;
      p += 1;
    } else if (starIdx !== -1) {
      p = starIdx + 1;
      matchIdx += 1;
      t = matchIdx;
    } else {
      return false;
    }
  }

  while (p < pattern.length && pattern[p] === "*") {
    p += 1;
  }

  return p === pattern.length;
}

function normalizePosixGlobTarget(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/");
  const stripped = unified.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  const segments = stripped.split("/");
  const out: string[] = [];
  for (const seg of segments) {
    if (seg.length === 0 || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") {
        out.pop();
      } else {
        out.push("..");
      }
    } else {
      out.push(seg);
    }
  }
  return out.join("/").normalize("NFC");
}

/**
 * Matches a POSIX relative path against a glob pattern supporting `**`, `*`,
 * and `?` over slash-delimited segments in `O(P * S)` segment DP time.
 *
 * @param relativePath Relative POSIX or OS path inside a `SourceRef` root.
 * @param globPattern Glob pattern such as `**\/*.md` or `**\/node_modules/**`.
 * @returns `true` if `relativePath` matches `globPattern`.
 */
export function matchesVaultGlob(
  relativePath: string,
  globPattern: string,
): boolean {
  const pathSegments = normalizePosixGlobTarget(relativePath)
    .split("/")
    .filter((seg) => seg.length > 0);
  const rawPatternSegments = normalizePosixGlobTarget(globPattern)
    .split("/")
    .filter((seg) => seg.length > 0);

  if (rawPatternSegments.length === 0) {
    return pathSegments.length === 0;
  }

  // Collapse adjacent "**" segments so matching stays strictly bounded.
  const patternSegments: string[] = [];
  for (const seg of rawPatternSegments) {
    if (seg === "**" && patternSegments[patternSegments.length - 1] === "**") {
      continue;
    }
    patternSegments.push(seg);
  }

  let prevRow = new Array<boolean>(pathSegments.length + 1).fill(false);
  prevRow[0] = true;

  for (const pSeg of patternSegments) {
    const nextRow = new Array<boolean>(pathSegments.length + 1).fill(false);
    if (pSeg === "**") {
      let seenTrue = false;
      for (let j = 0; j <= pathSegments.length; j += 1) {
        if (prevRow[j]) {
          seenTrue = true;
        }
        nextRow[j] = seenTrue;
      }
    } else {
      for (let j = 1; j <= pathSegments.length; j += 1) {
        if (
          prevRow[j - 1] &&
          matchWildcardSegment(pSeg, pathSegments[j - 1]!)
        ) {
          nextRow[j] = true;
        }
      }
    }
    prevRow = nextRow;
  }

  return prevRow[pathSegments.length] ?? false;
}

/**
 * Evaluates whether `relativePath` is included under `includeGlobs` and not
 * hidden by `excludeGlobs`.
 *
 * @param relativePath Source-relative POSIX path.
 * @param includeGlobs Include glob patterns (empty means include all).
 * @param excludeGlobs Exclude glob patterns.
 * @returns `true` when `relativePath` is visible in the source.
 */
export function shouldIncludeVaultPath(
  relativePath: string,
  includeGlobs: readonly string[],
  excludeGlobs: readonly string[],
): boolean {
  if (includeGlobs.length > 0) {
    const matchedInclude = includeGlobs.some((glob) =>
      matchesVaultGlob(relativePath, glob),
    );
    if (!matchedInclude) {
      return false;
    }
  }
  for (const glob of excludeGlobs) {
    if (matchesVaultGlob(relativePath, glob)) {
      return false;
    }
  }
  return true;
}

interface CollisionBucket {
  readonly sourceRefId: string;
  readonly parentDir: string;
  readonly foldedPath: string;
  readonly variants: Map<string, Set<"file" | "directory">>;
}

/**
 * Detects deterministic case-only filename and directory collisions (for
 * example, `Note.md` vs `note.md` or `Folder/a.md` vs `folder/b.md`) within the
 * same logical `SourceRef` root/parent after UTF-8 NFC + POSIX normalization.
 *
 * Reusable by both rename/create validation (`KVR-0040`) and `kveria doctor --vault`.
 *
 * Complexity: Time `O(N * D + K log K)` where `N` is entry count, `D` is average
 * path depth, and `K` is distinct path nodes; Space `O(N * D)`.
 *
 * @param entries Relative paths or `{ sourceRefId, relativePath, kind }` entries to inspect.
 * @param defaultSourceRefId Logical root ID applied to string entries (default `"default"`).
 * @returns Deterministically sorted list of case-only path collisions.
 */
export function detectCaseOnlyPathCollisions(
  entries: readonly (string | VaultRelativePathEntry)[],
  defaultSourceRefId = "default",
): readonly CaseOnlyPathCollision[] {
  const buckets = new Map<string, CollisionBucket>();

  const recordNode = (
    sourceRefId: string,
    parentDir: string,
    foldedPath: string,
    canonicalPath: string,
    kind: "file" | "directory",
  ): void => {
    const key = `${sourceRefId}\0${foldedPath}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        sourceRefId,
        parentDir,
        foldedPath,
        variants: new Map<string, Set<"file" | "directory">>(),
      };
      buckets.set(key, bucket);
    }
    let kindSet = bucket.variants.get(canonicalPath);
    if (kindSet === undefined) {
      kindSet = new Set<"file" | "directory">();
      bucket.variants.set(canonicalPath, kindSet);
    }
    kindSet.add(kind);
  };

  for (const entry of entries) {
    const sourceRefId =
      typeof entry === "string"
        ? defaultSourceRefId
        : (entry.sourceRefId ?? defaultSourceRefId);
    const rawRelPath = typeof entry === "string" ? entry : entry.relativePath;
    const leafKind: "file" | "directory" =
      typeof entry !== "string" &&
      (entry.kind === "dir" || entry.kind === "directory")
        ? "directory"
        : "file";

    let normalized: string;
    try {
      normalized = normalizeVaultRelativePath(rawRelPath, {
        allowRootDot: false,
      });
    } catch {
      continue;
    }

    const segments = normalized.split("/");
    let prefix = "";
    let foldedPrefix = "";

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const isLeaf = i === segments.length - 1;
      const parentDir = prefix;
      prefix = prefix.length === 0 ? seg : `${prefix}/${seg}`;
      foldedPrefix =
        foldedPrefix.length === 0
          ? seg.toLowerCase()
          : `${foldedPrefix}/${seg.toLowerCase()}`;

      recordNode(
        sourceRefId,
        parentDir,
        foldedPrefix,
        prefix,
        isLeaf ? leafKind : "directory",
      );
    }
  }

  const collisions: CaseOnlyPathCollision[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.variants.size <= 1) {
      continue;
    }
    const collidingPaths = [...bucket.variants.keys()].sort(compareStrings);
    const leafNames = new Set(
      collidingPaths.map((p) => {
        const idx = p.lastIndexOf("/");
        return idx === -1 ? p : p.slice(idx + 1);
      }),
    );
    const kinds = new Set<"file" | "directory">();
    for (const kindSet of bucket.variants.values()) {
      for (const k of kindSet) {
        kinds.add(k);
      }
    }
    if (leafNames.size <= 1 && kinds.size <= 1) {
      // Only an ancestor directory differed in case; skip redundant child noise.
      continue;
    }
    const kind: "file" | "directory" | "mixed" =
      kinds.size > 1 ? "mixed" : (kinds.values().next().value ?? "file");
    const firstPath = collidingPaths[0]!;
    const lastSlash = firstPath.lastIndexOf("/");
    const deterministicParentDir =
      lastSlash === -1 ? "" : firstPath.slice(0, lastSlash);
    collisions.push({
      sourceRefId: bucket.sourceRefId,
      kind,
      parentDir: deterministicParentDir,
      foldedPath: bucket.foldedPath,
      collidingPaths,
    });
  }

  collisions.sort((a, b) => {
    const srcCmp = compareStrings(a.sourceRefId, b.sourceRefId);
    if (srcCmp !== 0) {
      return srcCmp;
    }
    return compareStrings(a.foldedPath, b.foldedPath);
  });

  return collisions;
}

/**
 * Checks whether creating or renaming to `candidateRelativePath` would trigger
 * a case-only path collision against `existingRelativePaths` in the same logical root.
 *
 * @param candidateRelativePath Proposed target relative path.
 * @param existingRelativePaths Existing relative paths inside the same logical `SourceRef`.
 * @param sourceRefId Logical `SourceRef` identifier for the returned collision descriptor.
 * @returns The first matching `CaseOnlyPathCollision`, or `undefined` if collision-free.
 * @throws {Error} If `candidateRelativePath` violates `normalizeVaultRelativePath`.
 */
export function checkCaseOnlyPathCollision(
  candidateRelativePath: string,
  existingRelativePaths: readonly string[],
  sourceRefId = "default",
): CaseOnlyPathCollision | undefined {
  const normalizedCandidate = normalizeVaultRelativePath(
    candidateRelativePath,
    { allowRootDot: false },
  );
  const candidateLower = normalizedCandidate.toLowerCase();

  const collisions = detectCaseOnlyPathCollisions(
    [normalizedCandidate, ...existingRelativePaths],
    sourceRefId,
  );

  return collisions.find(
    (collision) =>
      collision.collidingPaths.some(
        (item) =>
          item === normalizedCandidate ||
          normalizedCandidate.startsWith(`${item}/`),
      ) || collision.foldedPath === candidateLower,
  );
}

/** Result returned by `allocateNextAvailableSegmentName`. */
export interface AllocatedSegmentNameResult {
  /** Collision-free segment name in UTF-8 NFC form. */
  readonly name: string;
  /** `true` if `desiredName` collided with an existing sibling. */
  readonly collided: boolean;
  /** Cause of the collision when `collided` is `true`. */
  readonly collisionReason?: "exact" | "case-only";
}

function splitSegmentExtension(fileName: string): {
  readonly base: string;
  readonly ext: string;
} {
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) {
    return { base: fileName, ext: "" };
  }
  return {
    base: fileName.slice(0, dotIdx),
    ext: fileName.slice(dotIdx),
  };
}

/**
 * Pure browser-safe allocator returning a collision-free sibling filename or
 * folder name (`Untitled.md` -> `Untitled 1.md` -> `Untitled 2.md`, or
 * `<base> N<ext>`) against `existingNames`, preventing both exact overwrites
 * and cross-OS case-only collisions.
 *
 * Complexity: Time `O(K * N)` where `K` is collision attempts and `N` is sibling count.
 *
 * @param desiredName Desired filename or folder segment.
 * @param existingNames Sibling entry names already present in the target directory.
 * @param maxAttempts Maximum numeric suffix attempts before throwing (default `10_000`).
 * @returns Non-colliding UTF-8 NFC name and collision telemetry.
 * @throws {Error} If `desiredName` is invalid or `maxAttempts` is exceeded.
 */
export function allocateNextAvailableSegmentName(
  desiredName: string,
  existingNames: readonly string[],
  maxAttempts = 10_000,
): AllocatedSegmentNameResult {
  const trimmed = desiredName.trim();
  if (
    trimmed.length === 0 ||
    hasControlCharsOrNul(desiredName) ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    WINDOWS_ILLEGAL_CHARS_RE.test(trimmed)
  ) {
    throw new Error(
      `desiredName must be a single valid filename without slashes, '..', or reserved symbols: "${desiredName}".`,
    );
  }
  const normalizedDesired = trimmed.normalize("NFC");
  const exactSet = new Set(existingNames.map((n) => n.normalize("NFC")));
  const foldedSet = new Set(
    existingNames.map((n) => n.normalize("NFC").toLowerCase()),
  );

  const checkCandidate = (
    candidate: string,
  ): {
    readonly collided: boolean;
    readonly reason?: "exact" | "case-only";
  } => {
    if (exactSet.has(candidate)) {
      return { collided: true, reason: "exact" };
    }
    if (foldedSet.has(candidate.toLowerCase())) {
      return { collided: true, reason: "case-only" };
    }
    return { collided: false };
  };

  const initialCheck = checkCandidate(normalizedDesired);
  if (!initialCheck.collided) {
    return {
      name: normalizedDesired,
      collided: false,
    };
  }

  const { base, ext } = splitSegmentExtension(normalizedDesired);
  for (let i = 1; i <= maxAttempts; i += 1) {
    const candidate = `${base} ${i}${ext}`.normalize("NFC");
    if (!checkCandidate(candidate).collided) {
      return {
        name: candidate,
        collided: true,
        collisionReason: initialCheck.reason,
      };
    }
  }

  throw new Error(
    `Unable to allocate a non-colliding name for "${normalizedDesired}" within ${maxAttempts} attempts.`,
  );
}
