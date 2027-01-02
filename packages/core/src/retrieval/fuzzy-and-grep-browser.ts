import { Fzf, basicMatch, byLengthAsc, extendedMatch } from "fzf";

/** Maximum permitted character length for regex grep patterns (ReDoS guard). */
export const MAX_VAULT_GREP_REGEX_LENGTH = 256;

/** Default maximum matches returned by a Vault grep search. */
export const DEFAULT_VAULT_GREP_MAX_MATCHES = 200;

/** Hard upper bound on matches returned by a Vault grep search. */
export const MAX_VAULT_GREP_MAX_MATCHES = 2000;

/** Hard upper bound on surrounding context lines returned per grep match. */
export const MAX_VAULT_GREP_CONTEXT_LINES = 5;

/** Maximum character length preserved for a single `lineText` preview. */
export const MAX_VAULT_GREP_LINE_PREVIEW_CHARS = 1024;

/** Maximum line length evaluated by regex matching to guarantee bounded execution. */
export const MAX_VAULT_GREP_REGEX_LINE_CHARS = 16_384;

/** Supported matching modes for `grepInMemoryDocuments` and `grepVaultSources`. */
export type VaultGrepMode = "literal" | "regex";

/** Single lexical match emitted by `grepInMemoryDocuments` or `grepVaultSources`. */
export interface VaultGrepMatch {
  readonly sourceRefId: string;
  readonly docPath: string;
  readonly relativePath: string;
  readonly line: number;
  readonly column: number;
  readonly utf8ByteOffset: number;
  readonly matchLength: number;
  readonly lineText: string;
  readonly beforeLines?: readonly string[];
  readonly afterLines?: readonly string[];
}

/** In-memory document descriptor accepted by `grepInMemoryDocuments`. */
export interface InMemoryGrepDocument {
  readonly sourceRefId: string;
  readonly docPath: string;
  readonly relativePath: string;
  readonly text: string;
}

/** Shared search options for lexical/regex Vault grep engines. */
export interface VaultGrepOptions {
  readonly pattern: string;
  readonly mode?: VaultGrepMode;
  readonly caseSensitive?: boolean;
  readonly wholeWord?: boolean;
  readonly sourceId?: string;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
  readonly maxMatches?: number;
  readonly offset?: number;
  readonly contextLines?: number;
}

/** Deterministic search report returned by `grepInMemoryDocuments` and `grepVaultSources`. */
export interface VaultGrepResult {
  readonly matches: readonly VaultGrepMatch[];
  readonly totalMatches: number;
  readonly truncated: boolean;
  readonly offset?: number;
  readonly hasMore?: boolean;
  readonly searchedFiles: number;
  readonly skippedBinaryFiles: number;
  readonly skippedOversizeFiles: number;
  readonly skippedUnavailableSources?: readonly string[];
}

/** Options configuring `fuzzyMatchItems` powered by `fzf`. */
export interface FuzzyMatchItemOptions<T> {
  readonly selector: (item: T) => string;
  readonly limit?: number;
  readonly extended?: boolean;
  readonly casing?: "smart-case" | "case-sensitive" | "case-insensitive";
}

/** Single ranked fuzzy match returned by `fuzzyMatchItems`. */
export interface FuzzyMatchResult<T> {
  readonly item: T;
  readonly score: number;
  readonly positions: readonly number[];
}

interface CompiledGrepMatcher {
  readonly mode: VaultGrepMode;
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly pattern: string;
  readonly needleLower: string;
  readonly regex?: RegExp;
}

const UNICODE_WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isWordBoundaryBefore(line: string, index: number): boolean {
  if (index <= 0) {
    return true;
  }
  const low = line.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = line.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      const cp = line.codePointAt(index - 2);
      return (
        cp === undefined || !UNICODE_WORD_CHAR_RE.test(String.fromCodePoint(cp))
      );
    }
  }
  return !UNICODE_WORD_CHAR_RE.test(line[index - 1]!);
}

function isWordBoundaryAfter(line: string, endIndex: number): boolean {
  if (endIndex >= line.length) {
    return true;
  }
  const cp = line.codePointAt(endIndex);
  return (
    cp === undefined || !UNICODE_WORD_CHAR_RE.test(String.fromCodePoint(cp))
  );
}

function isWholeWordHit(line: string, index: number, length: number): boolean {
  return (
    isWordBoundaryBefore(line, index) &&
    isWordBoundaryAfter(line, index + length)
  );
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function measureCodePointUtf8Bytes(
  text: string,
  index: number,
): { readonly utf16Step: number; readonly utf8Bytes: number } {
  const code = text.charCodeAt(index);
  if (code < 0x80) {
    return { utf16Step: 1, utf8Bytes: 1 };
  }
  if (code < 0x800) {
    return { utf16Step: 1, utf8Bytes: 2 };
  }
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const low = text.charCodeAt(index + 1);
    if (low >= 0xdc00 && low <= 0xdfff) {
      return { utf16Step: 2, utf8Bytes: 4 };
    }
  }
  return { utf16Step: 1, utf8Bytes: 3 };
}

/**
 * Computes exact UTF-8 byte length for a UTF-16 string in pure JS (`O(N)` time, `O(1)` space).
 *
 * @param text Input string.
 * @returns Byte length when encoded as UTF-8.
 */
export function utf8ByteLengthPure(text: string): number {
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const step = measureCodePointUtf8Bytes(text, i);
    bytes += step.utf8Bytes;
    i += step.utf16Step;
  }
  return bytes;
}

function isQuantifierChar(ch: string): boolean {
  return ch === "*" || ch === "+" || ch === "?";
}

function consumeQuantifierEnd(pattern: string, startIdx: number): number {
  const ch = pattern[startIdx];
  if (ch === undefined) {
    return -1;
  }
  if (isQuantifierChar(ch)) {
    return pattern[startIdx + 1] === "?" ? startIdx + 2 : startIdx + 1;
  }
  if (ch === "{") {
    let idx = startIdx + 1;
    let sawDigit = false;
    while (idx < pattern.length) {
      const c = pattern[idx]!;
      if (c >= "0" && c <= "9") {
        sawDigit = true;
        idx += 1;
      } else {
        break;
      }
    }
    if (!sawDigit) {
      return -1;
    }
    if (pattern[idx] === ",") {
      idx += 1;
      while (
        idx < pattern.length &&
        pattern[idx]! >= "0" &&
        pattern[idx]! <= "9"
      ) {
        idx += 1;
      }
    }
    if (pattern[idx] !== "}") {
      return -1;
    }
    idx += 1;
    if (pattern[idx] === "?") {
      idx += 1;
    }
    return idx;
  }
  return -1;
}

/**
 * Validates that a user-supplied regex pattern is bounded (`<= 256` chars),
 * syntactically balanced, and free of ReDoS-prone constructs such as nested
 * quantifiers, quantified alternations, adjacent quantifiers, or backreferences.
 *
 * Complexity: Time `O(P)`, Space `O(D)` where `P` is `pattern.length` and `D` is group depth.
 *
 * @param pattern Candidate regular expression source string.
 * @throws {Error} If the pattern is empty, exceeds 256 chars, is malformed, or risks backtracking.
 */
export function validateSafeRegexPattern(pattern: string): void {
  if (pattern.length === 0) {
    throw new Error("Regex search pattern must be non-empty.");
  }
  if (pattern.length > MAX_VAULT_GREP_REGEX_LENGTH) {
    throw new Error(
      `Regex search pattern exceeds maximum length of ${MAX_VAULT_GREP_REGEX_LENGTH} characters.`,
    );
  }

  interface GroupFrame {
    hasQuantifier: boolean;
    hasAlternation: boolean;
  }

  const stack: GroupFrame[] = [];
  let inCharClass = false;
  let lastAtomWasQuantified = false;
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i]!;

    if (ch === "\\") {
      if (i + 1 >= pattern.length) {
        throw new Error("Regex pattern cannot end with a trailing backslash.");
      }
      const next = pattern[i + 1]!;
      if (!inCharClass && ((next >= "1" && next <= "9") || next === "k")) {
        throw new Error(
          `Regex backreference "\\${next}" is not permitted for bounded-time search.`,
        );
      }
      lastAtomWasQuantified = false;
      i += 2;
      continue;
    }

    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
        lastAtomWasQuantified = false;
      }
      i += 1;
      continue;
    }

    if (ch === "[") {
      inCharClass = true;
      lastAtomWasQuantified = false;
      i += 1;
      if (pattern[i] === "^") {
        i += 1;
      }
      continue;
    }

    if (ch === "(") {
      stack.push({ hasQuantifier: false, hasAlternation: false });
      lastAtomWasQuantified = false;
      if (pattern[i + 1] === "?") {
        if (pattern.startsWith("(?<=", i) || pattern.startsWith("(?<!", i)) {
          i += 4;
          continue;
        }
        if (
          pattern.startsWith("(?:", i) ||
          pattern.startsWith("(?=", i) ||
          pattern.startsWith("(?!", i)
        ) {
          i += 3;
          continue;
        }
        if (pattern[i + 2] === "<") {
          const closeAngle = pattern.indexOf(">", i + 3);
          if (closeAngle !== -1) {
            i = closeAngle + 1;
            continue;
          }
        }
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === ")") {
      const frame = stack.pop();
      if (frame === undefined) {
        throw new Error("Regex pattern contains an unmatched closing ')'.");
      }
      i += 1;
      const quantEnd = consumeQuantifierEnd(pattern, i);
      if (quantEnd !== -1) {
        if (frame.hasQuantifier) {
          throw new Error(
            "Nested quantifiers inside a quantified group are rejected to prevent ReDoS.",
          );
        }
        if (frame.hasAlternation) {
          throw new Error(
            "Alternation inside a quantified group is rejected to prevent ReDoS.",
          );
        }
        if (stack.length > 0) {
          stack[stack.length - 1]!.hasQuantifier = true;
        }
        lastAtomWasQuantified = true;
        i = quantEnd;
      } else {
        if (frame.hasQuantifier && stack.length > 0) {
          stack[stack.length - 1]!.hasQuantifier = true;
        }
        if (frame.hasAlternation && stack.length > 0) {
          stack[stack.length - 1]!.hasAlternation = true;
        }
        lastAtomWasQuantified = false;
      }
      continue;
    }

    if (ch === "|") {
      if (stack.length > 0) {
        stack[stack.length - 1]!.hasAlternation = true;
      }
      lastAtomWasQuantified = false;
      i += 1;
      continue;
    }

    const quantEnd = consumeQuantifierEnd(pattern, i);
    if (quantEnd !== -1) {
      if (lastAtomWasQuantified) {
        throw new Error(
          "Adjacent quantifiers are rejected to prevent catastrophic backtracking.",
        );
      }
      if (stack.length > 0) {
        stack[stack.length - 1]!.hasQuantifier = true;
      }
      lastAtomWasQuantified = true;
      i = quantEnd;
      continue;
    }

    lastAtomWasQuantified = false;
    i += 1;
  }

  if (inCharClass) {
    throw new Error("Regex pattern contains an unclosed character class '['.");
  }
  if (stack.length > 0) {
    throw new Error("Regex pattern contains an unclosed group '('.");
  }
}

/**
 * Compiles and validates a literal or ReDoS-safe regular expression matcher.
 *
 * @param options Grep pattern, mode, and case-sensitivity options.
 * @returns Validated internal matcher object.
 * @throws {Error} If pattern is empty or fails safe-regex validation.
 */
function compileGrepMatcher(options: VaultGrepOptions): CompiledGrepMatcher {
  const mode: VaultGrepMode = options.mode ?? "literal";
  const caseSensitive = options.caseSensitive ?? false;
  const wholeWord = options.wholeWord ?? false;
  const pattern = options.pattern;

  if (pattern.length === 0) {
    throw new Error("Search pattern must be non-empty.");
  }

  if (mode === "regex") {
    validateSafeRegexPattern(pattern);
    const flags = caseSensitive ? "g" : "gi";
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, flags);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid regex pattern: ${detail}`, { cause: error });
    }
    return {
      mode,
      caseSensitive,
      wholeWord,
      pattern,
      needleLower: "",
      regex,
    };
  }

  return {
    mode,
    caseSensitive,
    wholeWord,
    pattern,
    needleLower: caseSensitive ? pattern : pattern.toLowerCase(),
  };
}

function clampMaxMatches(raw: number | undefined): number {
  if (raw === undefined) {
    return DEFAULT_VAULT_GREP_MAX_MATCHES;
  }
  if (!Number.isInteger(raw) || raw <= 0) {
    throw new Error(
      `maxMatches must be a positive integer; received ${String(raw)}.`,
    );
  }
  return Math.min(raw, MAX_VAULT_GREP_MAX_MATCHES);
}

function clampOffset(raw: number | undefined): number {
  if (raw === undefined) {
    return 0;
  }
  if (!Number.isInteger(raw) || raw < 0) {
    throw new Error(
      `offset must be a non-negative integer; received ${String(raw)}.`,
    );
  }
  return raw;
}

function clampContextLines(raw: number | undefined): number {
  if (raw === undefined) {
    return 0;
  }
  if (!Number.isInteger(raw) || raw < 0) {
    throw new Error(
      `contextLines must be a non-negative integer; received ${String(raw)}.`,
    );
  }
  return Math.min(raw, MAX_VAULT_GREP_CONTEXT_LINES);
}

function formatLinePreview(line: string): string {
  if (line.length <= MAX_VAULT_GREP_LINE_PREVIEW_CHARS) {
    return line;
  }
  return line.slice(0, MAX_VAULT_GREP_LINE_PREVIEW_CHARS);
}

function findLineMatches(
  line: string,
  matcher: CompiledGrepMatcher,
): Array<{ readonly index: number; readonly length: number }> {
  const hits: Array<{ readonly index: number; readonly length: number }> = [];

  if (matcher.mode === "regex" && matcher.regex !== undefined) {
    const boundedLine =
      line.length > MAX_VAULT_GREP_REGEX_LINE_CHARS
        ? line.slice(0, MAX_VAULT_GREP_REGEX_LINE_CHARS)
        : line;
    matcher.regex.lastIndex = 0;
    while (true) {
      const match = matcher.regex.exec(boundedLine);
      if (match === null) {
        break;
      }
      if (match[0].length === 0) {
        if (matcher.regex.lastIndex >= boundedLine.length) {
          break;
        }
        matcher.regex.lastIndex += 1;
        continue;
      }
      if (
        !matcher.wholeWord ||
        isWholeWordHit(boundedLine, match.index, match[0].length)
      ) {
        hits.push({ index: match.index, length: match[0].length });
      }
    }
    return hits;
  }

  const needle = matcher.needleLower;
  if (matcher.caseSensitive) {
    let from = 0;
    while (from <= line.length - needle.length) {
      const idx = line.indexOf(needle, from);
      if (idx === -1) {
        break;
      }
      if (!matcher.wholeWord || isWholeWordHit(line, idx, needle.length)) {
        hits.push({ index: idx, length: needle.length });
      }
      from = idx + Math.max(1, needle.length);
    }
    return hits;
  }

  const lineLower = line.toLowerCase();
  if (lineLower.length === line.length) {
    let from = 0;
    while (from <= lineLower.length - needle.length) {
      const idx = lineLower.indexOf(needle, from);
      if (idx === -1) {
        break;
      }
      if (!matcher.wholeWord || isWholeWordHit(line, idx, needle.length)) {
        hits.push({ index: idx, length: needle.length });
      }
      from = idx + Math.max(1, needle.length);
    }
    return hits;
  }

  // Fallback for rare locale/Unicode case-folding length shifts.
  const needleLen = matcher.pattern.length;
  let pos = 0;
  while (pos <= line.length - needleLen) {
    if (line.slice(pos, pos + needleLen).toLowerCase() === needle) {
      if (!matcher.wholeWord || isWholeWordHit(line, pos, needleLen)) {
        hits.push({ index: pos, length: needleLen });
      }
      pos += Math.max(1, needleLen);
    } else {
      pos += 1;
    }
  }
  return hits;
}

/**
 * Greps a single decoded document using a pre-validated matcher while computing
 * exact 1-based line/column coordinates and exact UTF-8 byte offsets.
 *
 * Complexity: Time `O(N)` for literal search over document length `N`, Space `O(L)` per line.
 *
 * @param doc Document metadata and UTF-16 text body.
 * @param options Search pattern and mode options.
 * @param remainingLimit Remaining match budget before truncation.
 * @returns Extracted matches up to `remainingLimit` and total match count in this document.
 */
export function grepSingleDocumentText(
  doc: InMemoryGrepDocument,
  options: VaultGrepOptions,
  remainingLimit: number = MAX_VAULT_GREP_MAX_MATCHES,
): {
  readonly matches: readonly VaultGrepMatch[];
  readonly totalInDoc: number;
} {
  const matcher = compileGrepMatcher(options);
  const contextLines = clampContextLines(options.contextLines);
  return grepSingleDocumentWithMatcher(
    doc,
    matcher,
    remainingLimit,
    contextLines,
  );
}

function extractContextSlices(
  lines: readonly string[],
  lineIndex: number,
  contextLines: number,
): {
  readonly beforeLines: readonly string[];
  readonly afterLines: readonly string[];
} {
  const start = Math.max(0, lineIndex - contextLines);
  const end = Math.min(lines.length, lineIndex + 1 + contextLines);
  return {
    beforeLines: lines.slice(start, lineIndex).map(formatLinePreview),
    afterLines: lines.slice(lineIndex + 1, end).map(formatLinePreview),
  };
}

function grepSingleDocumentWithMatcher(
  doc: InMemoryGrepDocument,
  matcher: CompiledGrepMatcher,
  remainingLimit: number,
  contextLines: number,
): {
  readonly matches: readonly VaultGrepMatch[];
  readonly totalInDoc: number;
} {
  const text = doc.text;
  if (text.length === 0) {
    return { matches: [], totalInDoc: 0 };
  }

  const allLines =
    contextLines > 0
      ? text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l))
      : null;

  const matches: VaultGrepMatch[] = [];
  let totalInDoc = 0;
  let lineNumber = 1;
  let lineStartPos = 0;
  let lineStartUtf8Byte = 0;

  while (lineStartPos <= text.length) {
    const nlIdx = text.indexOf("\n", lineStartPos);
    const hasNewline = nlIdx !== -1;
    const rawLineEnd = hasNewline ? nlIdx : text.length;
    const rawLine = text.slice(lineStartPos, rawLineEnd);
    const cleanLine = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    const lineHits = findLineMatches(cleanLine, matcher);
    if (lineHits.length > 0) {
      const preview = formatLinePreview(cleanLine);
      const context =
        allLines !== null
          ? extractContextSlices(allLines, lineNumber - 1, contextLines)
          : null;
      for (const hit of lineHits) {
        totalInDoc += 1;
        if (matches.length < remainingLimit) {
          const prefixBytes = utf8ByteLengthPure(cleanLine.slice(0, hit.index));
          matches.push({
            sourceRefId: doc.sourceRefId,
            docPath: doc.docPath,
            relativePath: doc.relativePath,
            line: lineNumber,
            column: hit.index + 1,
            utf8ByteOffset: lineStartUtf8Byte + prefixBytes,
            matchLength: hit.length,
            lineText: preview,
            ...(context !== null
              ? {
                  beforeLines: context.beforeLines,
                  afterLines: context.afterLines,
                }
              : {}),
          });
        }
      }
    }

    if (!hasNewline) {
      break;
    }

    lineStartUtf8Byte += utf8ByteLengthPure(rawLine) + 1;
    lineStartPos = rawLineEnd + 1;
    lineNumber += 1;
  }

  return { matches, totalInDoc };
}

/**
 * Sorts grep matches deterministically by `sourceRefId`, `relativePath`, `line`, and `column`.
 *
 * @param a First match.
 * @param b Second match.
 * @returns Sort comparator value.
 */
export function compareVaultGrepMatches(
  a: VaultGrepMatch,
  b: VaultGrepMatch,
): number {
  const bySource = compareStrings(a.sourceRefId, b.sourceRefId);
  if (bySource !== 0) {
    return bySource;
  }
  const byPath = compareStrings(a.relativePath, b.relativePath);
  if (byPath !== 0) {
    return byPath;
  }
  if (a.line !== b.line) {
    return a.line - b.line;
  }
  return a.column - b.column;
}

/**
 * Browser-pure lexical and ReDoS-safe regex grep across in-memory Vault
 * documents (zero `node:*` imports).
 *
 * Complexity: Time `O(TotalChars + M log M)` where `M` is collected matches, Space `O(M)`.
 *
 * @param docs In-memory document entries to search.
 * @param options Search pattern, mode, case sensitivity, `sourceId` filter, and `maxMatches`.
 * @returns Deterministically sorted matches and search diagnostics.
 * @throws {Error} If pattern is empty, regex is unsafe/invalid, or `maxMatches` is invalid.
 */
export function grepInMemoryDocuments(
  docs: readonly InMemoryGrepDocument[],
  options: VaultGrepOptions,
): VaultGrepResult {
  const matcher = compileGrepMatcher(options);
  const maxMatches = clampMaxMatches(options.maxMatches);
  const offset = clampOffset(options.offset);
  const contextLines = clampContextLines(options.contextLines);
  const collectBudget = offset + maxMatches;

  const includeGlobs = (options.includeGlobs ?? [])
    .map((g) => g.trim())
    .filter((g) => g.length > 0);
  const excludeGlobs = (options.excludeGlobs ?? [])
    .map((g) => g.trim())
    .filter((g) => g.length > 0);

  const filteredDocs = [...docs]
    .filter((doc) => {
      if (
        options.sourceId !== undefined &&
        doc.sourceRefId !== options.sourceId
      ) {
        return false;
      }
      if (
        (includeGlobs.length > 0 || excludeGlobs.length > 0) &&
        !shouldIncludeSourceFile(doc.relativePath, includeGlobs, excludeGlobs)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const bySource = compareStrings(a.sourceRefId, b.sourceRefId);
      if (bySource !== 0) {
        return bySource;
      }
      return compareStrings(a.relativePath, b.relativePath);
    });

  const collected: VaultGrepMatch[] = [];
  let totalMatches = 0;

  for (const doc of filteredDocs) {
    const remaining = Math.max(0, collectBudget - collected.length);
    const docRes = grepSingleDocumentWithMatcher(
      doc,
      matcher,
      remaining,
      contextLines,
    );
    totalMatches += docRes.totalInDoc;
    for (const hit of docRes.matches) {
      collected.push(hit);
    }
  }

  collected.sort(compareVaultGrepMatches);
  const capped = collected.slice(offset, offset + maxMatches);
  const hasMore = offset + capped.length < totalMatches;

  return {
    matches: capped,
    totalMatches,
    truncated: hasMore,
    offset,
    hasMore,
    searchedFiles: filteredDocs.length,
    skippedBinaryFiles: 0,
    skippedOversizeFiles: 0,
  };
}

/**
 * Ranks and filters arbitrary items using `fzf` (`extendedMatch` by default),
 * returning deterministic scores and sorted UTF-16 character highlight positions.
 *
 * @param items Candidate items to rank.
 * @param query Fuzzy or extended-search query string.
 * @param options Selector callback, optional `limit`, `extended` toggle, and `casing`.
 * @returns Ranked matches with sorted UTF-16 character `positions`.
 */
export function fuzzyMatchItems<T>(
  items: readonly T[],
  query: string,
  options: FuzzyMatchItemOptions<T>,
): FuzzyMatchResult<T>[] {
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit <= 0) {
    return [];
  }

  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return items.slice(0, limit).map((item) => ({
      item,
      score: 0,
      positions: [],
    }));
  }

  const indexed = items.map((item, index) => ({
    index,
    text: options.selector(item),
  }));

  const fzf = new Fzf(indexed, {
    selector: (entry) => entry.text,
    match: options.extended === false ? basicMatch : extendedMatch,
    casing: options.casing ?? "smart-case",
    limit,
    tiebreakers: [byLengthAsc],
  });

  return fzf.find(trimmed).map((entry) => ({
    item: items[entry.item.index]!,
    score: entry.score,
    positions: [...entry.positions].sort((a, b) => a - b),
  }));
}

function matchWildcardSegment(pattern: string, text: string): boolean {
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

/**
 * Matches a normalized POSIX relative path against a glob pattern (`**`, `*`, `?`)
 * in `O(P * S)` segment DP time without `RegExp` backtracking.
 *
 * @param relativePath Source-relative POSIX file path.
 * @param globPattern Glob pattern to evaluate.
 * @returns `true` if `relativePath` matches `globPattern`.
 */
export function matchesSourceGlob(
  relativePath: string,
  globPattern: string,
): boolean {
  const cleanRel = relativePath
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "");
  const cleanGlob = globPattern
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "");

  const pathSegments = cleanRel.split("/").filter((seg) => seg.length > 0);
  const rawPatternSegments = cleanGlob
    .split("/")
    .filter((seg) => seg.length > 0);

  if (rawPatternSegments.length === 0) {
    return pathSegments.length === 0;
  }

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
 * Evaluates `SourceRef.includeGlobs` and `SourceRef.excludeGlobs` for a relative path.
 *
 * @param relativePath Source-relative POSIX path.
 * @param includeGlobs Include glob list (empty matches all).
 * @param excludeGlobs Exclude glob list.
 * @returns `true` when included and not excluded.
 */
export function shouldIncludeSourceFile(
  relativePath: string,
  includeGlobs: readonly string[],
  excludeGlobs: readonly string[],
): boolean {
  if (includeGlobs.length > 0) {
    const matchedInclude = includeGlobs.some((glob) =>
      matchesSourceGlob(relativePath, glob),
    );
    if (!matchedInclude) {
      return false;
    }
  }
  for (const glob of excludeGlobs) {
    if (matchesSourceGlob(relativePath, glob)) {
      return false;
    }
  }
  return true;
}
