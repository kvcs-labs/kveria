/**
 * Browser-safe dual-syntax Markdown and Obsidian-style wikilink extraction and
 * style-preserving link rewriting utilities. Contains zero `node:*` imports and
 * uses linear `O(N)` character scanners immune to catastrophic regex backtracking.
 */

/** Supported Vault document link syntax families. */
export type VaultLinkSyntax = "wikilink" | "markdown";

/** Parsed relative Markdown link/image or Obsidian wikilink/embed with source offsets. */
export interface ParsedVaultLink {
  /** Link syntax family (`"wikilink"` for `[[...]]`/`![[...]]`, `"markdown"` for `[...](...)`/`![...](...)`). */
  readonly syntax: VaultLinkSyntax;
  /** `true` when prefixed by `!` (`![alt](...)` or `![[embed]]`). */
  readonly isEmbed: boolean;
  /** Trimmed link target path without `#anchor`, `?query`, `|alias`, or `"title"`. */
  readonly rawTarget: string;
  /** Optional `#heading` or `#^block` suffix including leading `#`, or `null` when absent. */
  readonly anchor: string | null;
  /** Optional `?query` string (Markdown links only) including leading `?`, or `null` when absent. */
  readonly query: string | null;
  /** Display label (`|alias` for wikilinks, `[label]` for Markdown links), or `null` when absent/empty. */
  readonly label: string | null;
  /** Complete matched syntax substring from the source text. */
  readonly rawMatch: string;
  /** Inclusive UTF-16 start offset of `rawMatch` in the source text. */
  readonly start: number;
  /** Exclusive UTF-16 end offset of `rawMatch` in the source text. */
  readonly end: number;
  /** Inclusive UTF-16 start offset of the replaceable target substring. */
  readonly targetStart: number;
  /** Exclusive UTF-16 end offset of the replaceable target substring. */
  readonly targetEnd: number;
  /** `true` when a Markdown link destination was wrapped in `<...>` angle brackets. */
  readonly angleBracketed: boolean;
}

/** Options accepted by `extractVaultLinks`. */
export interface ExtractVaultLinksOptions {
  /**
   * When `true`, preserves `kveria-media://` portable attachment links instead
   * of skipping them as external URI schemes (default `false`).
   */
  readonly includeKveriaMedia?: boolean;
}

/** Rename or move mapping passed to `rewriteVaultLinks`. */
export interface VaultLinkMove {
  /** Original POSIX path of the moved or renamed target file. */
  readonly oldPath: string;
  /** Destination POSIX path of the moved or renamed target file. */
  readonly newPath: string;
}

/** Single applied link rewrite entry produced by `rewriteVaultLinks`. */
export interface RewrittenVaultLink {
  /** Link syntax family (`"wikilink"` or `"markdown"`). */
  readonly syntax: VaultLinkSyntax;
  /** `true` when the matched link was an embed (`![...]` or `![[...]]`). */
  readonly isEmbed: boolean;
  /** Complete original matched link substring before rewriting. */
  readonly originalMatch: string;
  /** Complete link substring after replacing the target path. */
  readonly rewrittenMatch: string;
  /** Original trimmed link target path extracted from `originalMatch`. */
  readonly oldTarget: string;
  /** Rewritten target path written into `rewrittenMatch`. */
  readonly newTarget: string;
  /** Inclusive UTF-16 start offset of `originalMatch` in the input text. */
  readonly start: number;
  /** Exclusive UTF-16 end offset of `originalMatch` in the input text. */
  readonly end: number;
}

/** Options accepted by `rewriteVaultLinks`. */
export interface RewriteVaultLinksOptions {
  /** Current POSIX path of the document whose links are being rewritten. */
  readonly sourcePath: string;
  /** Previous POSIX path of the document if the source document itself moved. */
  readonly previousSourcePath?: string;
  /** Target file renames or moves (`oldPath` -> `newPath`). */
  readonly moves: readonly VaultLinkMove[];
  /** Known Vault-relative paths used for wikilink disambiguation. */
  readonly knownPaths?: readonly string[];
  /** Whether path matching is case-insensitive (default `false`). */
  readonly caseInsensitive?: boolean;
}

/** Result returned by `rewriteVaultLinks`. */
export interface RewriteVaultLinksResult {
  /** Rewritten Markdown content with original formatting preserved. */
  readonly content: string;
  /** `true` when at least one link target was updated. */
  readonly changed: boolean;
  /** Ordered list of individual link rewrites applied. */
  readonly rewrites: readonly RewrittenVaultLink[];
}

const SKIPPABLE_URI_SCHEMES = new Set<string>([
  "http",
  "https",
  "mailto",
  "kveria",
  "data",
  "javascript",
  "tel",
  "file",
  "ftp",
  "vbscript",
  "about",
  "blob",
]);

function isSpaceOrTab(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isSchemeChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2b ||
    code === 0x2d ||
    code === 0x2e
  );
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function trimSpan(
  text: string,
  start: number,
  end: number,
): { readonly start: number; readonly end: number } {
  let s = start;
  let e = end;
  while (s < e && isSpaceOrTab(text.charCodeAt(s))) {
    s += 1;
  }
  while (e > s && isSpaceOrTab(text.charCodeAt(e - 1))) {
    e -= 1;
  }
  return { start: s, end: e };
}

function isEscaped(text: string, lineStart: number, pos: number): boolean {
  let backslashes = 0;
  let cursor = pos - 1;
  while (cursor >= lineStart && text.charCodeAt(cursor) === 0x5c) {
    backslashes += 1;
    cursor -= 1;
  }
  return backslashes % 2 === 1;
}

function findMatchingBacktickSpanEnd(
  text: string,
  start: number,
  lineEnd: number,
  ticks: number,
): number {
  let i = start + ticks;
  while (i < lineEnd) {
    if (text.charCodeAt(i) === 0x60) {
      let run = 1;
      while (i + run < lineEnd && text.charCodeAt(i + run) === 0x60) {
        run += 1;
      }
      if (run === ticks) {
        return i + run;
      }
      i += run;
      continue;
    }
    i += 1;
  }
  return -1;
}

function parseFenceOpening(
  text: string,
  lineStart: number,
  lineEnd: number,
): { readonly charCode: number; readonly length: number } | null {
  let cursor = lineStart;
  while (cursor < lineEnd && isSpaceOrTab(text.charCodeAt(cursor))) {
    cursor += 1;
  }
  if (cursor >= lineEnd) {
    return null;
  }
  const fenceChar = text.charCodeAt(cursor);
  if (fenceChar !== 0x60 && fenceChar !== 0x7e) {
    return null;
  }
  let length = 1;
  while (
    cursor + length < lineEnd &&
    text.charCodeAt(cursor + length) === fenceChar
  ) {
    length += 1;
  }
  if (length < 3) {
    return null;
  }
  // CommonMark backtick info strings cannot contain backticks (prevents treating ```inline``` as a fence).
  if (fenceChar === 0x60) {
    for (let k = cursor + length; k < lineEnd; k += 1) {
      if (text.charCodeAt(k) === 0x60) {
        return null;
      }
    }
  }
  return { charCode: fenceChar, length };
}

function isFenceClosing(
  text: string,
  lineStart: number,
  lineEnd: number,
  fenceChar: number,
  minLength: number,
): boolean {
  let cursor = lineStart;
  while (cursor < lineEnd && isSpaceOrTab(text.charCodeAt(cursor))) {
    cursor += 1;
  }
  if (cursor >= lineEnd || text.charCodeAt(cursor) !== fenceChar) {
    return false;
  }
  let length = 1;
  while (
    cursor + length < lineEnd &&
    text.charCodeAt(cursor + length) === fenceChar
  ) {
    length += 1;
  }
  if (length < minLength) {
    return false;
  }
  for (let k = cursor + length; k < lineEnd; k += 1) {
    if (!isSpaceOrTab(text.charCodeAt(k))) {
      return false;
    }
  }
  return true;
}

function isSkippableTarget(
  rawTarget: string,
  includeKveriaMedia = false,
): boolean {
  const trimmed = rawTarget.trim();
  if (trimmed.length === 0) {
    return true;
  }
  if (trimmed.startsWith("#") || trimmed.startsWith("//")) {
    return true;
  }
  if (
    includeKveriaMedia &&
    trimmed.toLowerCase().startsWith("kveria-media://")
  ) {
    return false;
  }
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const schemeCandidate = trimmed.slice(0, colonIdx);
    let validScheme = isAsciiLetter(schemeCandidate.charCodeAt(0));
    if (validScheme) {
      for (let i = 1; i < schemeCandidate.length; i += 1) {
        if (!isSchemeChar(schemeCandidate.charCodeAt(i))) {
          validScheme = false;
          break;
        }
      }
    }
    if (validScheme) {
      const lowerScheme = schemeCandidate.toLowerCase();
      if (
        SKIPPABLE_URI_SCHEMES.has(lowerScheme) ||
        trimmed.slice(colonIdx, colonIdx + 3) === "://"
      ) {
        return true;
      }
      if (schemeCandidate.length >= 2) {
        return true;
      }
    }
  }
  return false;
}

function findUnescapedChar(
  text: string,
  start: number,
  end: number,
  targetCode: number,
): number {
  let i = start;
  while (i < end) {
    const code = text.charCodeAt(i);
    if (code === 0x5c && i + 1 < end) {
      i += 2;
      continue;
    }
    if (code === targetCode) {
      return i;
    }
    i += 1;
  }
  return -1;
}

function findClosingDoubleBracket(
  text: string,
  start: number,
  lineEnd: number,
): number {
  let i = start;
  while (i + 1 < lineEnd) {
    const code = text.charCodeAt(i);
    if (code === 0x5c && i + 1 < lineEnd) {
      i += 2;
      continue;
    }
    if (code === 0x5b && text.charCodeAt(i + 1) === 0x5b) {
      return -1;
    }
    if (code === 0x5d && text.charCodeAt(i + 1) === 0x5d) {
      return i;
    }
    i += 1;
  }
  return -2;
}

function findClosingLabelBracket(
  text: string,
  openBracketPos: number,
  lineEnd: number,
  failedTickLengths: Set<number>,
): { readonly closePos: number; readonly hitNestedOpen: boolean } {
  let i = openBracketPos + 1;
  while (i < lineEnd) {
    const code = text.charCodeAt(i);
    if (code === 0x5c && i + 1 < lineEnd) {
      i += 2;
      continue;
    }
    if (code === 0x60) {
      let ticks = 1;
      while (i + ticks < lineEnd && text.charCodeAt(i + ticks) === 0x60) {
        ticks += 1;
      }
      if (!failedTickLengths.has(ticks)) {
        const spanEnd = findMatchingBacktickSpanEnd(text, i, lineEnd, ticks);
        if (spanEnd !== -1) {
          i = spanEnd;
          continue;
        }
        failedTickLengths.add(ticks);
      }
      i += ticks;
      continue;
    }
    if (code === 0x5b) {
      return { closePos: -1, hitNestedOpen: true };
    }
    if (code === 0x5d) {
      return { closePos: i, hitNestedOpen: false };
    }
    i += 1;
  }
  return { closePos: -1, hitNestedOpen: false };
}

interface LineScanMemo {
  readonly failedTickLengths: Set<number>;
  noDoubleCloseBracket: boolean;
  noClosingBracket: boolean;
  noClosingAngle: boolean;
  readonly failedTitleQuotes: Set<number>;
  lastCloseParenChecked: boolean;
  lastCloseParenPos: number;
  bareParenMap: Map<number, number> | undefined;
}

function buildLineBareParenMap(
  text: string,
  lineStart: number,
  lineEnd: number,
): Map<number, number> {
  const map = new Map<number, number>();
  const stack: number[] = [];
  let i = lineStart;

  while (i < lineEnd) {
    const code = text.charCodeAt(i);
    if (code === 0x5c && i + 1 < lineEnd) {
      i += 2;
      continue;
    }
    if (isSpaceOrTab(code)) {
      if (stack.length > 0) {
        const top = stack.pop()!;
        // Encode whitespace position at parenDepth === 0 as -(pos + 3).
        map.set(top, -(i + 3));
        while (stack.length > 0) {
          map.set(stack.pop()!, -1);
        }
      }
      i += 1;
      continue;
    }
    if (code === 0x28) {
      stack.push(i);
      i += 1;
      continue;
    }
    if (code === 0x29) {
      if (stack.length > 0) {
        map.set(stack.pop()!, i);
      }
      i += 1;
      continue;
    }
    i += 1;
  }

  while (stack.length > 0) {
    map.set(stack.pop()!, -1);
  }
  return map;
}

function getLineLastCloseParenPos(
  text: string,
  lineStart: number,
  lineEnd: number,
  memo: LineScanMemo,
): number {
  if (!memo.lastCloseParenChecked) {
    memo.lastCloseParenChecked = true;
    const found = lineEnd > lineStart ? text.lastIndexOf(")", lineEnd - 1) : -1;
    memo.lastCloseParenPos = found >= lineStart ? found : -1;
  }
  return memo.lastCloseParenPos;
}

function parseMarkdownDestination(
  text: string,
  lineStart: number,
  openParenPos: number,
  lineEnd: number,
  memo: LineScanMemo,
): {
  readonly hrefStart: number;
  readonly hrefEnd: number;
  readonly closeParenPos: number;
  readonly angleBracketed: boolean;
} | null {
  let cursor = openParenPos + 1;
  while (cursor < lineEnd && isSpaceOrTab(text.charCodeAt(cursor))) {
    cursor += 1;
  }
  if (cursor >= lineEnd) {
    return null;
  }

  let hrefStart = cursor;
  let hrefEnd = cursor;
  let angleBracketed = false;
  let scanAfterHref = cursor;

  if (text.charCodeAt(cursor) === 0x3c) {
    if (memo.noClosingAngle) {
      return null;
    }
    angleBracketed = true;
    hrefStart = cursor + 1;
    const closeAngle = findUnescapedChar(text, hrefStart, lineEnd, 0x3e);
    if (closeAngle === -1) {
      memo.noClosingAngle = true;
      return null;
    }
    hrefEnd = closeAngle;
    scanAfterHref = closeAngle + 1;
  } else {
    if (memo.bareParenMap !== undefined) {
      const mapped = memo.bareParenMap.get(openParenPos);
      if (mapped === -1) {
        return null;
      }
      if (mapped !== undefined && mapped >= 0) {
        return {
          hrefStart,
          hrefEnd: mapped,
          closeParenPos: mapped,
          angleBracketed: false,
        };
      }
      if (mapped !== undefined && mapped <= -3) {
        const spacePos = -mapped - 3;
        hrefEnd = spacePos;
        scanAfterHref = spacePos;
      } else {
        return null;
      }
    } else {
      let parenDepth = 0;
      let i = cursor;
      let foundBareEnd = false;
      while (i < lineEnd) {
        const code = text.charCodeAt(i);
        if (code === 0x5c && i + 1 < lineEnd) {
          i += 2;
          continue;
        }
        if (code === 0x28) {
          parenDepth += 1;
          i += 1;
          continue;
        }
        if (code === 0x29) {
          if (parenDepth === 0) {
            hrefEnd = i;
            return {
              hrefStart,
              hrefEnd,
              closeParenPos: i,
              angleBracketed: false,
            };
          }
          parenDepth -= 1;
          i += 1;
          continue;
        }
        if (isSpaceOrTab(code)) {
          hrefEnd = i;
          scanAfterHref = i;
          foundBareEnd = true;
          break;
        }
        i += 1;
      }
      if (!foundBareEnd) {
        memo.bareParenMap = buildLineBareParenMap(text, lineStart, lineEnd);
        return null;
      }
    }
  }

  while (
    scanAfterHref < lineEnd &&
    isSpaceOrTab(text.charCodeAt(scanAfterHref))
  ) {
    scanAfterHref += 1;
  }
  if (scanAfterHref >= lineEnd) {
    return null;
  }
  if (text.charCodeAt(scanAfterHref) === 0x29) {
    return {
      hrefStart,
      hrefEnd,
      closeParenPos: scanAfterHref,
      angleBracketed,
    };
  }

  const lastCloseParen = getLineLastCloseParenPos(
    text,
    lineStart,
    lineEnd,
    memo,
  );
  if (lastCloseParen < scanAfterHref) {
    return null;
  }

  // Allow optional CommonMark link title ("title", 'title', or (title)) before closing ')'.
  const titleQuote = text.charCodeAt(scanAfterHref);
  if (titleQuote === 0x22 || titleQuote === 0x27 || titleQuote === 0x28) {
    if (memo.failedTitleQuotes.has(titleQuote)) {
      return null;
    }
    const closeTitleCode = titleQuote === 0x28 ? 0x29 : titleQuote;
    const closeTitlePos = findUnescapedChar(
      text,
      scanAfterHref + 1,
      lineEnd,
      closeTitleCode,
    );
    if (closeTitlePos === -1) {
      memo.failedTitleQuotes.add(titleQuote);
      return null;
    }
    let afterTitle = closeTitlePos + 1;
    while (afterTitle < lineEnd && isSpaceOrTab(text.charCodeAt(afterTitle))) {
      afterTitle += 1;
    }
    if (afterTitle < lineEnd && text.charCodeAt(afterTitle) === 0x29) {
      return {
        hrefStart,
        hrefEnd,
        closeParenPos: afterTitle,
        angleBracketed,
      };
    }
  }

  if (memo.bareParenMap === undefined && !angleBracketed) {
    memo.bareParenMap = buildLineBareParenMap(text, lineStart, lineEnd);
  }
  return null;
}

/**
 * Normalizes a POSIX relative or root-style path without `node:path`, collapsing
 * `.` and `..` segments and converting backslashes to `/`.
 *
 * Complexity: Time `O(N)`, Space `O(N)`.
 *
 * @param rawPath Raw POSIX or slash-separated path string.
 * @returns Normalized NFC POSIX path (`""` for empty or `"."`).
 */
export function normalizePosixPath(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/").trim().normalize("NFC");
  const isAbs = unified.startsWith("/");
  const segments = unified.split("/");
  const out: string[] = [];

  for (const seg of segments) {
    if (seg.length === 0 || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") {
        out.pop();
      } else if (!isAbs) {
        out.push("..");
      }
    } else {
      out.push(seg);
    }
  }

  if (isAbs) {
    return `/${out.join("/")}`;
  }
  return out.join("/");
}

/**
 * Returns the normalized POSIX parent directory of `posixPath` (`""` when at root).
 *
 * @param posixPath Normalized POSIX file or directory path.
 * @returns Parent directory path, or `""` if `posixPath` has no parent segment.
 */
export function getPosixDirname(posixPath: string): string {
  const norm = normalizePosixPath(posixPath);
  const idx = norm.lastIndexOf("/");
  if (idx === -1) {
    return "";
  }
  if (idx === 0) {
    return "/";
  }
  return norm.slice(0, idx);
}

/**
 * Returns the final filename segment of `posixPath`.
 *
 * @param posixPath Normalized POSIX path.
 * @returns Basename segment (`""` when empty or `"/"`).
 */
export function getPosixBasename(posixPath: string): string {
  const norm = normalizePosixPath(posixPath);
  if (norm === "" || norm === "/") {
    return "";
  }
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

/**
 * Resolves `relativeRef` against `baseDir` using pure POSIX path semantics.
 *
 * @param baseDir Base directory path (`""` for root).
 * @param relativeRef Relative or root-anchored path reference.
 * @returns Normalized POSIX path.
 */
export function resolvePosixPath(baseDir: string, relativeRef: string): string {
  const refNorm = relativeRef.replace(/\\/g, "/").trim();
  if (refNorm.startsWith("/")) {
    return normalizePosixPath(refNorm);
  }
  const dirNorm = normalizePosixPath(baseDir);
  if (dirNorm === "" || dirNorm === ".") {
    return normalizePosixPath(refNorm);
  }
  if (dirNorm === "/") {
    return normalizePosixPath(`/${refNorm}`);
  }
  return normalizePosixPath(`${dirNorm}/${refNorm}`);
}

/**
 * Computes a normalized POSIX relative path from directory `fromDir` to target
 * path `toPath` without `node:path`.
 *
 * Complexity: Time `O(N)`, Space `O(N)`.
 *
 * @param fromDir Source directory path (`""` for root).
 * @param toPath Target file path.
 * @returns Normalized POSIX relative path from `fromDir` to `toPath`.
 */
export function computePosixRelativePath(
  fromDir: string,
  toPath: string,
): string {
  const normFrom = normalizePosixPath(fromDir);
  const normTo = normalizePosixPath(toPath);

  const fromParts =
    normFrom === "" || normFrom === "/"
      ? []
      : normFrom.replace(/^\/+/, "").split("/");
  const toParts =
    normTo === "" || normTo === "/"
      ? []
      : normTo.replace(/^\/+/, "").split("/");

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }

  const ups = fromParts.length - common;
  const relParts: string[] = [];
  for (let i = 0; i < ups; i += 1) {
    relParts.push("..");
  }
  for (let i = common; i < toParts.length; i += 1) {
    relParts.push(toParts[i]!);
  }

  return relParts.length === 0 ? "." : relParts.join("/");
}

function hasMarkdownExtension(pathValue: string): boolean {
  const lower = pathValue.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown");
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

function safeDecodeUriComponent(raw: string): string {
  if (!raw.includes("%")) {
    return raw;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function encodeNonAsciiIfOriginalEscaped(
  segment: string,
  preservePercentEncodedNonAscii: boolean,
): string {
  if (!preservePercentEncodedNonAscii) {
    return segment;
  }
  let out = "";
  for (let i = 0; i < segment.length; i += 1) {
    const code = segment.charCodeAt(i);
    if (code <= 0x7f) {
      out += segment[i]!;
      continue;
    }
    // Preserve UTF-16 surrogate pairs when percent-encoding non-ASCII characters.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < segment.length) {
      const next = segment.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += encodeURIComponent(segment.slice(i, i + 2));
        i += 1;
        continue;
      }
    }
    try {
      out += encodeURIComponent(segment[i]!);
    } catch {
      out += segment[i]!;
    }
  }
  return out;
}

function encodeMarkdownDestinationPath(
  pathValue: string,
  angleBracketed: boolean,
  originalRawTarget: string,
): string {
  const preservePercentEncodedNonAscii = /%[89A-Fa-f][0-9A-Fa-f]/.test(
    originalRawTarget,
  );
  const segments = pathValue.split("/");
  const encodedSegments = segments.map((seg) => {
    if (seg === "." || seg === ".." || seg.length === 0) {
      return seg;
    }
    // Encode ASCII reserved chars first so literal '%' becomes '%25' BEFORE percent-encoding non-ASCII UTF-8 bytes.
    let asciiEncoded = "";
    for (let i = 0; i < seg.length; i += 1) {
      const ch = seg[i]!;
      switch (ch) {
        case "%":
          asciiEncoded += "%25";
          break;
        case " ":
          asciiEncoded += angleBracketed ? " " : "%20";
          break;
        case "#":
          asciiEncoded += "%23";
          break;
        case "?":
          asciiEncoded += "%3F";
          break;
        case "(":
          asciiEncoded += angleBracketed ? "(" : "%28";
          break;
        case ")":
          asciiEncoded += angleBracketed ? ")" : "%29";
          break;
        case "<":
          asciiEncoded += angleBracketed ? "%3C" : "<";
          break;
        case ">":
          asciiEncoded += angleBracketed ? "%3E" : ">";
          break;
        default:
          asciiEncoded += ch;
          break;
      }
    }
    return encodeNonAsciiIfOriginalEscaped(
      asciiEncoded,
      preservePercentEncodedNonAscii,
    );
  });
  return encodedSegments.join("/");
}

/**
 * Extracts all local relative Markdown links/images (`[label](path#anchor)`,
 * `![alt](path)`) and Obsidian-style wikilinks/embeds (`[[wikilink]]`,
 * `[[wikilink|alias]]`, `[[wikilink#heading]]`, `![[embed]]`) in linear `O(N)`
 * time, excluding fenced code blocks, inline code spans, backslash escapes,
 * external URI schemes (`http://`, `https://`, `mailto:`, `kveria://`, `data:`,
 * etc.), and `#pure-anchor` links.
 *
 * Complexity: Time `O(N)` in character length, Space `O(K)` in matched links.
 *
 * @param text Raw Markdown document content.
 * @param options Optional extraction flags (e.g. `includeKveriaMedia`).
 * @returns Ordered array of `ParsedVaultLink` descriptors with exact UTF-16 spans.
 */
export function extractVaultLinks(
  text: string,
  options: ExtractVaultLinksOptions = {},
): readonly ParsedVaultLink[] {
  const includeKveriaMedia = options.includeKveriaMedia === true;
  const links: ParsedVaultLink[] = [];
  let activeFenceChar = 0;
  let activeFenceLength = 0;

  let lineStart = 0;
  while (lineStart <= text.length) {
    const newlineIdx = text.indexOf("\n", lineStart);
    const rawLineEnd = newlineIdx === -1 ? text.length : newlineIdx;
    const lineEnd =
      rawLineEnd > lineStart && text.charCodeAt(rawLineEnd - 1) === 0x0d
        ? rawLineEnd - 1
        : rawLineEnd;

    if (activeFenceChar !== 0) {
      if (
        isFenceClosing(
          text,
          lineStart,
          lineEnd,
          activeFenceChar,
          activeFenceLength,
        )
      ) {
        activeFenceChar = 0;
        activeFenceLength = 0;
      }
      if (newlineIdx === -1) {
        break;
      }
      lineStart = newlineIdx + 1;
      continue;
    }

    const fence = parseFenceOpening(text, lineStart, lineEnd);
    if (fence !== null) {
      activeFenceChar = fence.charCode;
      activeFenceLength = fence.length;
      if (newlineIdx === -1) {
        break;
      }
      lineStart = newlineIdx + 1;
      continue;
    }

    const memo: LineScanMemo = {
      failedTickLengths: new Set<number>(),
      noDoubleCloseBracket: false,
      noClosingBracket: false,
      noClosingAngle: false,
      failedTitleQuotes: new Set<number>(),
      lastCloseParenChecked: false,
      lastCloseParenPos: -1,
      bareParenMap: undefined,
    };

    let i = lineStart;
    while (i < lineEnd) {
      const code = text.charCodeAt(i);

      // Respect backslash escapes.
      if (code === 0x5c && i + 1 < lineEnd) {
        i += 2;
        continue;
      }

      // Skip inline backtick code spans without backtracking on unclosed runs.
      if (code === 0x60) {
        let ticks = 1;
        while (i + ticks < lineEnd && text.charCodeAt(i + ticks) === 0x60) {
          ticks += 1;
        }
        if (!memo.failedTickLengths.has(ticks)) {
          const spanEnd = findMatchingBacktickSpanEnd(text, i, lineEnd, ticks);
          if (spanEnd !== -1) {
            i = spanEnd;
            continue;
          }
          memo.failedTickLengths.add(ticks);
        }
        i += ticks;
        continue;
      }

      const isBang = code === 0x21;
      const isWikilinkStart =
        (code === 0x5b && i + 1 < lineEnd && text.charCodeAt(i + 1) === 0x5b) ||
        (isBang &&
          i + 2 < lineEnd &&
          text.charCodeAt(i + 1) === 0x5b &&
          text.charCodeAt(i + 2) === 0x5b);

      if (isWikilinkStart) {
        if (!memo.noDoubleCloseBracket) {
          const contentStart = isBang ? i + 3 : i + 2;
          const closePos = findClosingDoubleBracket(
            text,
            contentStart,
            lineEnd,
          );
          if (closePos >= 0) {
            const matchEnd = closePos + 2;
            const pipePos = findUnescapedChar(
              text,
              contentStart,
              closePos,
              0x7c,
            );
            const targetSectionEnd = pipePos === -1 ? closePos : pipePos;
            const hashPos = text.indexOf("#", contentStart);
            const hasAnchor = hashPos !== -1 && hashPos < targetSectionEnd;
            const rawTargetBoundary = hasAnchor ? hashPos : targetSectionEnd;
            const trimmedTarget = trimSpan(
              text,
              contentStart,
              rawTargetBoundary,
            );
            const rawTarget = text.slice(
              trimmedTarget.start,
              trimmedTarget.end,
            );

            if (
              rawTarget.length > 0 &&
              !isSkippableTarget(rawTarget, includeKveriaMedia)
            ) {
              const anchor = hasAnchor
                ? text.slice(hashPos, targetSectionEnd).trim()
                : null;
              const rawAlias =
                pipePos === -1 ? "" : text.slice(pipePos + 1, closePos).trim();
              links.push({
                syntax: "wikilink",
                isEmbed: isBang,
                rawTarget,
                anchor: anchor !== null && anchor.length > 0 ? anchor : null,
                query: null,
                label: rawAlias.length > 0 ? rawAlias : null,
                rawMatch: text.slice(i, matchEnd),
                start: i,
                end: matchEnd,
                targetStart: trimmedTarget.start,
                targetEnd: trimmedTarget.end,
                angleBracketed: false,
              });
            }
            i = matchEnd;
            continue;
          }
          if (closePos === -2) {
            memo.noDoubleCloseBracket = true;
          }
        }
        i += isBang ? 2 : 1;
        continue;
      }

      const isMarkdownLinkStart =
        code === 0x5b ||
        (isBang && i + 1 < lineEnd && text.charCodeAt(i + 1) === 0x5b);

      if (isMarkdownLinkStart) {
        const openBracketPos = isBang ? i + 1 : i;
        if (!memo.noClosingBracket) {
          const labelScan = findClosingLabelBracket(
            text,
            openBracketPos,
            lineEnd,
            memo.failedTickLengths,
          );
          if (labelScan.closePos === -1) {
            if (!labelScan.hitNestedOpen) {
              memo.noClosingBracket = true;
            }
            i = openBracketPos + 1;
            continue;
          }
          const closeBracketPos = labelScan.closePos;
          if (
            closeBracketPos + 1 < lineEnd &&
            text.charCodeAt(closeBracketPos + 1) === 0x28 &&
            !isEscaped(text, lineStart, closeBracketPos + 1)
          ) {
            const dest = parseMarkdownDestination(
              text,
              lineStart,
              closeBracketPos + 1,
              lineEnd,
              memo,
            );
            if (dest !== null) {
              const matchEnd = dest.closeParenPos + 1;
              const rawHref = text.slice(dest.hrefStart, dest.hrefEnd);
              const hashRelIdx = rawHref.indexOf("#");
              const beforeHashEnd =
                hashRelIdx === -1 ? rawHref.length : hashRelIdx;
              const queryRelIdx = rawHref.slice(0, beforeHashEnd).indexOf("?");
              const pathEndRel =
                queryRelIdx === -1 ? beforeHashEnd : queryRelIdx;

              const targetStart = dest.hrefStart;
              const targetEnd = dest.hrefStart + pathEndRel;
              const trimmedTarget = trimSpan(text, targetStart, targetEnd);
              const rawTarget = text.slice(
                trimmedTarget.start,
                trimmedTarget.end,
              );

              if (!isSkippableTarget(rawTarget, includeKveriaMedia)) {
                const query =
                  queryRelIdx === -1
                    ? null
                    : rawHref.slice(queryRelIdx, beforeHashEnd);
                const anchor =
                  hashRelIdx === -1 ? null : rawHref.slice(hashRelIdx);
                const label = text
                  .slice(openBracketPos + 1, closeBracketPos)
                  .trim();
                links.push({
                  syntax: "markdown",
                  isEmbed: isBang,
                  rawTarget,
                  anchor: anchor !== null && anchor.length > 0 ? anchor : null,
                  query: query !== null && query.length > 0 ? query : null,
                  label: label.length > 0 ? label : null,
                  rawMatch: text.slice(i, matchEnd),
                  start: i,
                  end: matchEnd,
                  targetStart: trimmedTarget.start,
                  targetEnd: trimmedTarget.end,
                  angleBracketed: dest.angleBracketed,
                });
              }
              i = matchEnd;
              continue;
            }
          }
        }
        i = openBracketPos + 1;
        continue;
      }

      i += 1;
    }

    if (newlineIdx === -1) {
      break;
    }
    lineStart = newlineIdx + 1;
  }

  return links;
}

interface NormalizedMoveEntry {
  readonly oldPath: string;
  readonly newPath: string;
  readonly oldKey: string;
  readonly newKey: string;
}

function toKey(pathValue: string, caseInsensitive: boolean): string {
  const norm = normalizePosixPath(pathValue);
  return caseInsensitive ? norm.toLowerCase() : norm;
}

function resolveMoveMatchForPath(
  candidatePath: string,
  moveByOldKey: ReadonlyMap<string, NormalizedMoveEntry>,
  caseInsensitive: boolean,
): NormalizedMoveEntry | undefined {
  const key = toKey(candidatePath, caseInsensitive);
  const exact = moveByOldKey.get(key);
  if (exact !== undefined) {
    return exact;
  }
  if (!hasMarkdownExtension(candidatePath)) {
    return (
      moveByOldKey.get(toKey(`${candidatePath}.md`, caseInsensitive)) ??
      moveByOldKey.get(toKey(`${candidatePath}.markdown`, caseInsensitive))
    );
  }
  return undefined;
}

function resolveWikilinkPreMoveMatch(
  rawTarget: string,
  prevSourceDir: string,
  moveByOldKey: ReadonlyMap<string, NormalizedMoveEntry>,
  preMovePathsByBasename: ReadonlyMap<string, readonly string[]>,
  preMovePathsByBasenameNoExt: ReadonlyMap<string, readonly string[]>,
  preMovePathSet: ReadonlySet<string>,
  caseInsensitive: boolean,
):
  | {
      readonly move: NormalizedMoveEntry;
      readonly mode: "relative" | "path" | "basename";
    }
  | undefined {
  const forward = rawTarget.replace(/\\/g, "/").trim().normalize("NFC");

  // 1. Explicit relative wikilink: [[./note]] or [[../dir/note]]
  if (forward.startsWith("./") || forward.startsWith("../")) {
    const resolved = resolvePosixPath(prevSourceDir, forward);
    const move = resolveMoveMatchForPath(
      resolved,
      moveByOldKey,
      caseInsensitive,
    );
    return move !== undefined ? { move, mode: "relative" } : undefined;
  }

  // 2. Explicit path wikilink: [[dir/sub/note]] or [[dir/sub/note.md]]
  if (forward.includes("/")) {
    const rootCandidate = normalizePosixPath(forward);
    const rootMove = resolveMoveMatchForPath(
      rootCandidate,
      moveByOldKey,
      caseInsensitive,
    );
    if (rootMove !== undefined) {
      return { move: rootMove, mode: "path" };
    }
    if (prevSourceDir !== "" && prevSourceDir !== "/") {
      const relCandidate = resolvePosixPath(prevSourceDir, forward);
      const relMove = resolveMoveMatchForPath(
        relCandidate,
        moveByOldKey,
        caseInsensitive,
      );
      if (relMove !== undefined) {
        return { move: relMove, mode: "path" };
      }
    }
    return undefined;
  }

  // 3. Basename wikilink: [[note]] or [[note.md]]
  const hasExt = hasMarkdownExtension(forward);
  if (prevSourceDir !== "" && prevSourceDir !== "/") {
    const siblingPath = resolvePosixPath(prevSourceDir, forward);
    const siblingKey = toKey(siblingPath, caseInsensitive);
    const siblingExistsUnmoved =
      preMovePathSet.has(siblingKey) ||
      (!hasExt &&
        (preMovePathSet.has(toKey(`${siblingPath}.md`, caseInsensitive)) ||
          preMovePathSet.has(
            toKey(`${siblingPath}.markdown`, caseInsensitive),
          )));
    const siblingMove = resolveMoveMatchForPath(
      siblingPath,
      moveByOldKey,
      caseInsensitive,
    );
    if (siblingMove !== undefined) {
      return { move: siblingMove, mode: "basename" };
    }
    if (siblingExistsUnmoved) {
      return undefined;
    }
  }

  // Root-level file takes precedence over nested files for bare wikilinks.
  const rootKey = toKey(forward, caseInsensitive);
  const rootExistsUnmoved =
    preMovePathSet.has(rootKey) ||
    (!hasExt &&
      (preMovePathSet.has(toKey(`${forward}.md`, caseInsensitive)) ||
        preMovePathSet.has(toKey(`${forward}.markdown`, caseInsensitive))));
  const rootMove = resolveMoveMatchForPath(
    forward,
    moveByOldKey,
    caseInsensitive,
  );
  if (rootMove !== undefined) {
    return { move: rootMove, mode: "basename" };
  }
  if (rootExistsUnmoved) {
    return undefined;
  }

  // Otherwise resolve deterministically among matching basenames in the vault.
  const lookupKey = caseInsensitive ? forward.toLowerCase() : forward;
  const candidates = hasExt
    ? (preMovePathsByBasename.get(lookupKey) ?? [])
    : (preMovePathsByBasenameNoExt.get(stripMarkdownExtension(lookupKey)) ??
      []);

  if (candidates.length === 0) {
    return undefined;
  }
  const winner = candidates[0]!;
  const winnerMove = moveByOldKey.get(toKey(winner, caseInsensitive));
  return winnerMove !== undefined
    ? { move: winnerMove, mode: "basename" }
    : undefined;
}

function formatWikilinkRewriteTarget(
  originalRawTarget: string,
  mode: "relative" | "path" | "basename",
  sourceDir: string,
  newPath: string,
  postMoveBasenameCounts: ReadonlyMap<string, number>,
  postMoveBasenameNoExtCounts: ReadonlyMap<string, number>,
  caseInsensitive: boolean,
): string {
  const forwardOrig = originalRawTarget
    .replace(/\\/g, "/")
    .trim()
    .normalize("NFC");
  const keepExtension =
    hasMarkdownExtension(forwardOrig) || !hasMarkdownExtension(newPath);
  const formattedPath = keepExtension
    ? newPath
    : stripMarkdownExtension(newPath);

  if (mode === "relative") {
    let rel = computePosixRelativePath(sourceDir, formattedPath);
    if (
      forwardOrig.startsWith("./") &&
      !rel.startsWith("../") &&
      !rel.startsWith("./")
    ) {
      rel = `./${rel}`;
    }
    return rel;
  }

  if (mode === "path") {
    return formattedPath;
  }

  const baseName = getPosixBasename(formattedPath);
  const baseKey = caseInsensitive ? baseName.toLowerCase() : baseName;
  const isAmbiguous = keepExtension
    ? (postMoveBasenameCounts.get(baseKey) ?? 0) > 1
    : (postMoveBasenameNoExtCounts.get(stripMarkdownExtension(baseKey)) ?? 0) >
      1;

  return isAmbiguous ? formattedPath : baseName;
}

/**
 * Rewrites local Markdown links/images and Obsidian-style wikilinks/embeds in
 * `text` according to `options.moves`, preserving each link's original syntax,
 * aliases, `#heading`/`#^block` anchors, `?query`, `"title"`, angle brackets,
 * and basename vs. path disambiguation.
 *
 * Complexity: Time `O(N + K)` where `N` is document length and `K` is link count;
 * Space `O(N + M)` where `M` is `moves.length + knownPaths.length`.
 *
 * @param text Raw Markdown document content.
 * @param options Source document path, file move mappings, and disambiguation context.
 * @returns Updated document content and detailed list of applied rewrites.
 */
export function rewriteVaultLinks(
  text: string,
  options: RewriteVaultLinksOptions,
): RewriteVaultLinksResult {
  const caseInsensitive = options.caseInsensitive ?? false;
  const sourcePath = normalizePosixPath(options.sourcePath);
  const previousSourcePath =
    options.previousSourcePath !== undefined
      ? normalizePosixPath(options.previousSourcePath)
      : sourcePath;
  const sourceDir = getPosixDirname(sourcePath);
  const prevSourceDir = getPosixDirname(previousSourcePath);
  const sourceMoved = sourcePath !== previousSourcePath;

  if (options.moves.length === 0 && !sourceMoved) {
    return {
      content: text,
      changed: false,
      rewrites: [],
    };
  }

  const moveByOldKey = new Map<string, NormalizedMoveEntry>();
  const movedOldKeys = new Set<string>();

  for (const rawMove of options.moves) {
    const oldPath = normalizePosixPath(rawMove.oldPath);
    const newPath = normalizePosixPath(rawMove.newPath);
    const oldKey = toKey(oldPath, caseInsensitive);
    const newKey = toKey(newPath, caseInsensitive);
    if (oldPath.length === 0 || newPath.length === 0) {
      continue;
    }
    movedOldKeys.add(oldKey);
    moveByOldKey.set(oldKey, {
      oldPath,
      newPath,
      oldKey,
      newKey,
    });
  }

  const preMovePathsMap = new Map<string, string>();
  const postMovePathsMap = new Map<string, string>();

  if (options.knownPaths !== undefined) {
    for (const rawKnown of options.knownPaths) {
      const norm = normalizePosixPath(rawKnown);
      if (norm.length === 0) {
        continue;
      }
      const key = toKey(norm, caseInsensitive);
      preMovePathsMap.set(key, norm);
      if (!movedOldKeys.has(key)) {
        postMovePathsMap.set(key, norm);
      }
    }
  }
  for (const move of moveByOldKey.values()) {
    preMovePathsMap.set(move.oldKey, move.oldPath);
    postMovePathsMap.set(move.newKey, move.newPath);
  }

  const sortedPreMovePaths = [...preMovePathsMap.values()].sort(compareStrings);
  const preMovePathSet = new Set<string>(
    sortedPreMovePaths.map((p) => toKey(p, caseInsensitive)),
  );
  const preMovePathsByBasename = new Map<string, string[]>();
  const preMovePathsByBasenameNoExt = new Map<string, string[]>();

  for (const p of sortedPreMovePaths) {
    const base = getPosixBasename(p);
    const baseKey = caseInsensitive ? base.toLowerCase() : base;
    const baseList = preMovePathsByBasename.get(baseKey);
    if (baseList !== undefined) {
      baseList.push(p);
    } else {
      preMovePathsByBasename.set(baseKey, [p]);
    }

    const baseNoExtKey = stripMarkdownExtension(baseKey);
    const noExtList = preMovePathsByBasenameNoExt.get(baseNoExtKey);
    if (noExtList !== undefined) {
      noExtList.push(p);
    } else {
      preMovePathsByBasenameNoExt.set(baseNoExtKey, [p]);
    }
  }

  const postMoveBasenameCounts = new Map<string, number>();
  const postMoveBasenameNoExtCounts = new Map<string, number>();
  for (const p of postMovePathsMap.values()) {
    const base = getPosixBasename(p);
    const baseKey = caseInsensitive ? base.toLowerCase() : base;
    postMoveBasenameCounts.set(
      baseKey,
      (postMoveBasenameCounts.get(baseKey) ?? 0) + 1,
    );
    const noExtKey = stripMarkdownExtension(baseKey);
    postMoveBasenameNoExtCounts.set(
      noExtKey,
      (postMoveBasenameNoExtCounts.get(noExtKey) ?? 0) + 1,
    );
  }

  const parsedLinks = extractVaultLinks(text);
  if (parsedLinks.length === 0) {
    return {
      content: text,
      changed: false,
      rewrites: [],
    };
  }

  const rewrites: RewrittenVaultLink[] = [];
  const chunks: string[] = [];
  let cursor = 0;

  for (const link of parsedLinks) {
    let nextTarget: string | undefined;

    if (link.syntax === "markdown") {
      const decodedTarget = safeDecodeUriComponent(
        link.rawTarget.replace(/\\/g, "/"),
      );
      const isRootAnchored = decodedTarget.startsWith("/");
      const resolvedOld = isRootAnchored
        ? normalizePosixPath(decodedTarget.slice(1))
        : resolvePosixPath(prevSourceDir, decodedTarget);

      const matchedMove = resolveMoveMatchForPath(
        resolvedOld,
        moveByOldKey,
        caseInsensitive,
      );

      if (matchedMove !== undefined || (sourceMoved && !isRootAnchored)) {
        const finalTargetPath =
          matchedMove !== undefined ? matchedMove.newPath : resolvedOld;
        const keepMdExtension =
          hasMarkdownExtension(decodedTarget) ||
          !hasMarkdownExtension(finalTargetPath);
        const formattedTarget = keepMdExtension
          ? finalTargetPath
          : stripMarkdownExtension(finalTargetPath);

        let formattedRef: string;
        if (isRootAnchored) {
          formattedRef = `/${formattedTarget}`;
        } else {
          let rel = computePosixRelativePath(sourceDir, formattedTarget);
          if (
            decodedTarget.startsWith("./") &&
            !rel.startsWith("../") &&
            !rel.startsWith("./")
          ) {
            rel = `./${rel}`;
          }
          formattedRef = rel;
        }

        const encodedRef = encodeMarkdownDestinationPath(
          formattedRef,
          link.angleBracketed,
          link.rawTarget,
        );
        if (encodedRef !== link.rawTarget) {
          nextTarget = encodedRef;
        }
      }
    } else {
      const resolvedMatch = resolveWikilinkPreMoveMatch(
        link.rawTarget,
        prevSourceDir,
        moveByOldKey,
        preMovePathsByBasename,
        preMovePathsByBasenameNoExt,
        preMovePathSet,
        caseInsensitive,
      );

      if (resolvedMatch !== undefined) {
        const candidate = formatWikilinkRewriteTarget(
          link.rawTarget,
          resolvedMatch.mode,
          sourceDir,
          resolvedMatch.move.newPath,
          postMoveBasenameCounts,
          postMoveBasenameNoExtCounts,
          caseInsensitive,
        );
        if (candidate !== link.rawTarget) {
          nextTarget = candidate;
        }
      } else if (
        sourceMoved &&
        (link.rawTarget.trim().startsWith("./") ||
          link.rawTarget.trim().startsWith("../"))
      ) {
        const forwardOrig = link.rawTarget.replace(/\\/g, "/").trim();
        const resolvedOld = resolvePosixPath(prevSourceDir, forwardOrig);
        let rel = computePosixRelativePath(sourceDir, resolvedOld);
        if (
          forwardOrig.startsWith("./") &&
          !rel.startsWith("../") &&
          !rel.startsWith("./")
        ) {
          rel = `./${rel}`;
        }
        if (rel !== link.rawTarget) {
          nextTarget = rel;
        }
      }
    }

    if (nextTarget !== undefined) {
      chunks.push(text.slice(cursor, link.targetStart));
      chunks.push(nextTarget);
      cursor = link.targetEnd;

      const rewrittenMatch =
        text.slice(link.start, link.targetStart) +
        nextTarget +
        text.slice(link.targetEnd, link.end);

      rewrites.push({
        syntax: link.syntax,
        isEmbed: link.isEmbed,
        originalMatch: link.rawMatch,
        rewrittenMatch,
        oldTarget: link.rawTarget,
        newTarget: nextTarget,
        start: link.start,
        end: link.end,
      });
    }
  }

  if (rewrites.length === 0) {
    return {
      content: text,
      changed: false,
      rewrites: [],
    };
  }

  chunks.push(text.slice(cursor));
  return {
    content: chunks.join(""),
    changed: true,
    rewrites,
  };
}
