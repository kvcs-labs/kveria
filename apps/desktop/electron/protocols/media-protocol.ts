import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import {
  extname,
  isAbsolute,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveKveriaPaths,
  type EnvMap,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import { IpcProtocolError } from "../ipc-protocol.ts";
import type { IpcMainInvokeHandler } from "../main.ts";

/** Custom Electron protocol scheme for strictly scoped local Vault media reads. */
export const KVERIA_MEDIA_SCHEME = "kveria-media" as const;

/** Canonical IPC channel resolving a visual region anchor onto a scoped `kveria-media://` URL. */
export const MEDIA_RESOLVE_REGION_CHANNEL =
  "kveria:media:resolveRegion" as const;

/** Strict allowlist mapping safe media file extensions to canonical MIME types. */
export const SAFE_MEDIA_MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
} as const;

/** Union of all MIME types served by `kveria-media://`. */
export type MediaMimeType =
  (typeof SAFE_MEDIA_MIME_TYPES)[keyof typeof SAFE_MEDIA_MIME_TYPES];

/** Supported semantic region categories for visual/multimodal document grounding. */
export type VisualRegionKind =
  | "speech-bubble"
  | "narration"
  | "sfx"
  | "caption"
  | "handwriting"
  | "table"
  | "diagram"
  | "visual-scene";

/** Dual-anchor spatial metadata schema for visual documents. */
export interface VisualRegionAnchor {
  readonly assetSha256: string;
  readonly pageIndex: number;
  readonly spreadSide?: "left" | "right" | "full";
  readonly panelId?: string;
  readonly readingOrderIndex: number;
  readonly bbox: readonly [number, number, number, number];
  readonly regionSha256?: string;
  readonly regionKind: VisualRegionKind;
  readonly extractorId: string;
  readonly extractorVersion: string;
}

/** Optional pixel-space bounding rectangle with optional source dimensions. */
export interface PixelRegionBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly imageWidth?: number;
  readonly imageHeight?: number;
}

/** Request payload accepted by `kveria:media:resolveRegion` and `resolveMediaRegion`. */
export interface ResolveMediaRegionRequest {
  readonly vaultId: string;
  readonly sourceId: string;
  readonly relativePath: string;
  readonly page?: number;
  readonly bbox?: readonly [number, number, number, number];
  readonly pixelBounds?: PixelRegionBounds;
  readonly anchor?: Partial<VisualRegionAnchor>;
}

/** Normalized and validated spatial region metadata returned by `resolveMediaRegion`. */
export interface ValidatedMediaRegionAnchor {
  readonly page: number;
  readonly pageIndex: number;
  readonly bbox?: readonly [number, number, number, number];
  readonly pixelBounds?: PixelRegionBounds;
  readonly spreadSide?: "left" | "right" | "full";
  readonly panelId?: string;
  readonly readingOrderIndex?: number;
  readonly regionKind?: VisualRegionKind;
  readonly assetSha256?: string;
  readonly regionSha256?: string;
  readonly extractorId?: string;
  readonly extractorVersion?: string;
}

/** Resolved canonical `kveria-media://` URL and validated spatial region descriptor. */
export interface ResolvedMediaRegionResult {
  readonly url: string;
  readonly regionUrl: string;
  readonly vaultId: string;
  readonly sourceId: string;
  readonly relativePath: string;
  readonly mimeType: MediaMimeType;
  readonly anchor: ValidatedMediaRegionAnchor;
}

/** Privileges configuration accepted by Electron `protocol.registerSchemesAsPrivileged`. */
export interface ElectronCustomSchemePrivileges {
  readonly standard?: boolean;
  readonly secure?: boolean;
  readonly supportFetchAPI?: boolean;
  readonly corsEnabled?: boolean;
  readonly stream?: boolean;
}

/** Minimal Electron `protocol` surface decoupled from the live Electron binary. */
export interface ElectronProtocolLike {
  handle(
    scheme: string,
    handler: (request: Request) => Response | Promise<Response>,
  ): void;
  unhandle?(scheme: string): void;
  registerSchemesAsPrivileged?(
    customSchemes: ReadonlyArray<{
      readonly scheme: string;
      readonly privileges?: ElectronCustomSchemePrivileges;
    }>,
  ): void;
}

/** Configuration options controlling Vault confinement for `kveria-media://`. */
export interface MediaProtocolHandlerOptions {
  readonly getActiveVault?: () => VaultManifest | null;
  readonly manifests?: readonly VaultManifest[];
  readonly resolveVault?: (vaultId: string) => VaultManifest | null;
  readonly rootResolver?: (rootUri: string) => string;
  readonly env?: EnvMap;
}

/** Scoped `kveria-media://` protocol handler and region resolver instance. */
export interface MediaProtocolHandler {
  readonly scheme: typeof KVERIA_MEDIA_SCHEME;
  handleRequest(request: Request | string): Promise<Response>;
  resolveRegion(payload: unknown): ResolvedMediaRegionResult;
}

/** Outcome of parsing an HTTP `Range: bytes=...` header against a resource byte size. */
export type ParsedByteRangeResult =
  | { readonly kind: "none" }
  | {
      readonly kind: "satisfiable";
      readonly start: number;
      readonly end: number;
    }
  | { readonly kind: "unsatisfiable" };

const VAULT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SOURCE_REF_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: false });

const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const VALID_SPREAD_SIDES: ReadonlySet<string> = new Set([
  "left",
  "right",
  "full",
]);

const VALID_REGION_KINDS: ReadonlySet<string> = new Set<VisualRegionKind>([
  "speech-bubble",
  "narration",
  "sfx",
  "caption",
  "handwriting",
  "table",
  "diagram",
  "visual-scene",
]);

const STRIPPED_SVG_ELEMENTS: ReadonlySet<string> = new Set([
  "script",
  "foreignobject",
]);

const SVG_URI_ATTRIBUTES: ReadonlySet<string> = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "poster",
  "data",
  "codebase",
  "background",
]);

const NAMED_XML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  colon: ":",
  tab: "\t",
  newline: "\n",
};

function createErrorResponse(
  status: number,
  message: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  const headers = new Headers({
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    ...extraHeaders,
  });
  return new Response(message, { status, headers });
}

function isAsciiHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function isAsciiDecimalDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function trimLeadingAsciiZeros(digits: string): string {
  let idx = 0;
  while (idx < digits.length && digits[idx] === "0") {
    idx += 1;
  }
  return digits.slice(idx);
}

function decodeHtmlEntities(raw: string): string {
  let out = "";
  let i = 0;

  while (i < raw.length) {
    if (raw[i] !== "&") {
      out += raw[i]!;
      i += 1;
      continue;
    }

    if (raw[i + 1] === "#") {
      const nextCh = raw[i + 2];
      if (nextCh === "x" || nextCh === "X") {
        let j = i + 3;
        while (j < raw.length && isAsciiHexDigit(raw.charCodeAt(j))) {
          j += 1;
        }
        if (j > i + 3) {
          const trimmed = trimLeadingAsciiZeros(raw.slice(i + 3, j));
          const codePoint =
            trimmed.length === 0
              ? 0
              : trimmed.length > 6
                ? 0x110000
                : Number.parseInt(trimmed, 16);
          out +=
            codePoint > 0 && codePoint <= 0x10ffff
              ? String.fromCodePoint(codePoint)
              : "\uFFFD";
          i = raw[j] === ";" ? j + 1 : j;
          continue;
        }
      } else {
        let j = i + 2;
        while (j < raw.length && isAsciiDecimalDigit(raw.charCodeAt(j))) {
          j += 1;
        }
        if (j > i + 2) {
          const trimmed = trimLeadingAsciiZeros(raw.slice(i + 2, j));
          const codePoint =
            trimmed.length === 0
              ? 0
              : trimmed.length > 7
                ? 0x110000
                : Number.parseInt(trimmed, 10);
          out +=
            codePoint > 0 && codePoint <= 0x10ffff
              ? String.fromCodePoint(codePoint)
              : "\uFFFD";
          i = raw[j] === ";" ? j + 1 : j;
          continue;
        }
      }
    } else {
      const semi = raw.indexOf(";", i + 1);
      if (semi !== -1 && semi - i <= 16) {
        const named = NAMED_XML_ENTITIES[raw.slice(i + 1, semi).toLowerCase()];
        if (named !== undefined) {
          out += named;
          i = semi + 1;
          continue;
        }
      }
    }

    out += "&";
    i += 1;
  }

  return out;
}

function stripXmlNamespacePrefix(lowerName: string): string {
  const colonIdx = lowerName.lastIndexOf(":");
  return colonIdx === -1 ? lowerName : lowerName.slice(colonIdx + 1);
}

function decodeCssEscapes(text: string): string {
  let out = "";
  let i = 0;

  while (i < text.length) {
    if (text[i] !== "\\" || i + 1 >= text.length) {
      out += text[i]!;
      i += 1;
      continue;
    }

    let j = i + 1;
    while (
      j < text.length &&
      j - (i + 1) < 6 &&
      isAsciiHexDigit(text.charCodeAt(j))
    ) {
      j += 1;
    }
    if (j > i + 1) {
      const hex = trimLeadingAsciiZeros(text.slice(i + 1, j));
      const codePoint = hex.length === 0 ? 0 : Number.parseInt(hex, 16);
      out +=
        codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : "\uFFFD";
      if (j < text.length && /\s/.test(text[j]!)) {
        j += 1;
      }
      i = j;
      continue;
    }

    out += text[i + 1]!;
    i += 2;
  }

  return out;
}

function stripAsciiControlsAndWhitespace(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      continue;
    }
    out += text[i]!;
  }
  return out;
}

const SAFE_RASTER_DATA_URI_PREFIXES: readonly string[] = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/jpg;base64,",
  "data:image/gif;base64,",
  "data:image/webp;base64,",
  "data:image/bmp;base64,",
  "data:image/avif;base64,",
  "data:image/x-icon;base64,",
];

function isSafeRasterDataUri(compactLowerUri: string): boolean {
  for (const prefix of SAFE_RASTER_DATA_URI_PREFIXES) {
    if (compactLowerUri.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function isAsciiSchemeChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 45 ||
    code === 46
  );
}

function hasUnsafeDataUri(compactLower: string): boolean {
  let searchFrom = 0;
  while (searchFrom < compactLower.length) {
    const idx = compactLower.indexOf("data:", searchFrom);
    if (idx === -1) {
      return false;
    }
    const isSchemeStart =
      idx === 0 || !isAsciiSchemeChar(compactLower.charCodeAt(idx - 1));
    if (isSchemeStart && !isSafeRasterDataUri(compactLower.slice(idx))) {
      return true;
    }
    searchFrom = idx + 5;
  }
  return false;
}

function isDangerousUriValue(rawValue: string): boolean {
  const decoded = decodeHtmlEntities(rawValue);
  const compact = stripAsciiControlsAndWhitespace(decoded).toLowerCase();
  if (compact.startsWith("javascript:") || compact.startsWith("vbscript:")) {
    return true;
  }
  if (compact.startsWith("data:")) {
    return !isSafeRasterDataUri(compact);
  }
  return false;
}

function hasDangerousCssValue(rawValue: string): boolean {
  const entityDecoded = decodeHtmlEntities(rawValue);
  const cssDecoded = decodeCssEscapes(entityDecoded);
  const compact = stripAsciiControlsAndWhitespace(cssDecoded).toLowerCase();
  return (
    compact.includes("javascript:") ||
    compact.includes("vbscript:") ||
    hasUnsafeDataUri(compact) ||
    compact.includes("expression(") ||
    compact.includes("@import")
  );
}

function isEventAttributeName(lowerName: string): boolean {
  if (!lowerName.startsWith("on") || lowerName.length < 3) {
    return false;
  }
  for (let i = 2; i < lowerName.length; i += 1) {
    const code = lowerName.charCodeAt(i);
    if (code < 97 || code > 122) {
      return false;
    }
  }
  return true;
}

function scanTagCloseIndex(
  input: string,
  ltIndex: number,
): { readonly gtIndex: number; readonly hasNestedLt: boolean } {
  let quote: string | null = null;
  for (let i = ltIndex + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "<") {
      return { gtIndex: -1, hasNestedLt: true };
    } else if (ch === ">") {
      return { gtIndex: i, hasNestedLt: false };
    }
  }
  return { gtIndex: -1, hasNestedLt: false };
}

interface ParsedSvgAttribute {
  readonly name: string;
  readonly lowerName: string;
  readonly value: string | undefined;
  readonly rawText: string;
}

function parseSvgAttributes(rawAttrs: string): ParsedSvgAttribute[] {
  const attrs: ParsedSvgAttribute[] = [];
  let i = 0;

  while (i < rawAttrs.length) {
    while (i < rawAttrs.length && /\s/.test(rawAttrs[i]!)) {
      i += 1;
    }
    if (i >= rawAttrs.length) {
      break;
    }

    const nameStart = i;
    while (i < rawAttrs.length && !/[\s=/>]/.test(rawAttrs[i]!)) {
      i += 1;
    }
    const name = rawAttrs.slice(nameStart, i);
    if (name.length === 0) {
      i += 1;
      continue;
    }

    let cursor = i;
    while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor]!)) {
      cursor += 1;
    }

    let value: string | undefined;
    if (cursor < rawAttrs.length && rawAttrs[cursor] === "=") {
      cursor += 1;
      while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor]!)) {
        cursor += 1;
      }
      if (cursor < rawAttrs.length) {
        const quote = rawAttrs[cursor]!;
        if (quote === '"' || quote === "'") {
          cursor += 1;
          const valStart = cursor;
          while (cursor < rawAttrs.length && rawAttrs[cursor] !== quote) {
            cursor += 1;
          }
          value = rawAttrs.slice(valStart, cursor);
          if (cursor < rawAttrs.length && rawAttrs[cursor] === quote) {
            cursor += 1;
          }
        } else {
          const valStart = cursor;
          while (cursor < rawAttrs.length && !/\s/.test(rawAttrs[cursor]!)) {
            cursor += 1;
          }
          value = rawAttrs.slice(valStart, cursor);
        }
      } else {
        value = "";
      }
      i = cursor;
    } else {
      value = undefined;
    }

    attrs.push({
      name,
      lowerName: name.toLowerCase(),
      value,
      rawText: rawAttrs.slice(nameStart, i),
    });
  }

  return attrs;
}

function shouldStripSvgAnimationTag(
  localLowerTag: string,
  attrs: readonly ParsedSvgAttribute[],
): boolean {
  if (
    localLowerTag !== "set" &&
    localLowerTag !== "animate" &&
    localLowerTag !== "animatetransform" &&
    localLowerTag !== "animatemotion"
  ) {
    return false;
  }
  const attrNameEntry = attrs.find(
    (attr) => stripXmlNamespacePrefix(attr.lowerName) === "attributename",
  );
  if (attrNameEntry?.value !== undefined) {
    const target = stripAsciiControlsAndWhitespace(
      decodeHtmlEntities(attrNameEntry.value),
    ).toLowerCase();
    const localTarget = stripXmlNamespacePrefix(target);
    if (
      isEventAttributeName(localTarget) ||
      SVG_URI_ATTRIBUTES.has(localTarget)
    ) {
      return true;
    }
  }
  return false;
}

function isSafeXmlDeclaration(trimmedInside: string): boolean {
  if (!trimmedInside.startsWith("?")) {
    return false;
  }
  const piBody = trimmedInside.slice(1).trimStart().toLowerCase();
  const isXmlDecl =
    piBody === "xml" ||
    piBody.startsWith("xml ") ||
    piBody.startsWith("xml\t") ||
    piBody.startsWith("xml\r") ||
    piBody.startsWith("xml\n") ||
    piBody.startsWith("xml?");
  return isXmlDecl && !hasDangerousCssValue(trimmedInside);
}

function scanDoctypeEndIndex(input: string, ltIndex: number): number {
  let bracketDepth = 0;
  let quote: string | null = null;
  for (let i = ltIndex + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === ">" && bracketDepth === 0) {
      return i;
    }
  }
  return input.length - 1;
}

function findStyleClosingTag(
  input: string,
  fromIndex: number,
): {
  readonly closeLt: number;
  readonly closeGt: number;
  readonly closeTagName: string;
} | null {
  let cursor = fromIndex;
  while (cursor < input.length) {
    const lt = input.indexOf("<", cursor);
    if (lt === -1) {
      return null;
    }
    const scanResult = scanTagCloseIndex(input, lt);
    if (scanResult.hasNestedLt || scanResult.gtIndex === -1) {
      cursor = lt + 1;
      continue;
    }
    const inside = input.slice(lt + 1, scanResult.gtIndex).trim();
    if (inside.startsWith("/")) {
      const body = inside.slice(1).trimStart();
      let nameEnd = 0;
      while (nameEnd < body.length && !/[\s/>]/.test(body[nameEnd]!)) {
        nameEnd += 1;
      }
      const closeTagName = body.slice(0, nameEnd);
      if (stripXmlNamespacePrefix(closeTagName.toLowerCase()) === "style") {
        return {
          closeLt: lt,
          closeGt: scanResult.gtIndex,
          closeTagName,
        };
      }
    }
    cursor = scanResult.gtIndex + 1;
  }
  return null;
}

/**
 * Sanitizes an untrusted SVG document string in linear `O(N)` time by stripping
 * `<script>` and `<foreignObject>` blocks (including XML-namespaced variants),
 * inline `on*` event attributes, dangerous `javascript:`/`vbscript:`/`data:*`
 * URI attributes, processing instructions (`<?xml-stylesheet...?>`), `<!DOCTYPE>`
 * / `<!ENTITY>` declarations, and unsafe `<style>` / CSS expressions without
 * regex backtracking.
 *
 * Complexity: Time `O(N)` in input character length, Space `O(N)`.
 *
 * @param svgText Raw UTF-8 SVG document text.
 * @returns Sanitized SVG markup safe for isolated image rendering.
 */
export function sanitizeSvgContent(svgText: string): string {
  const out: string[] = [];
  const skippedStack: string[] = [];
  let i = 0;

  while (i < svgText.length) {
    const lt = svgText.indexOf("<", i);
    if (lt === -1) {
      if (skippedStack.length === 0) {
        out.push(svgText.slice(i));
      }
      break;
    }

    if (lt > i && skippedStack.length === 0) {
      out.push(svgText.slice(i, lt));
    }

    if (skippedStack.length === 0 && svgText.startsWith("<!--", lt)) {
      const commentEnd = svgText.indexOf("-->", lt + 4);
      const endPos = commentEnd === -1 ? svgText.length : commentEnd + 3;
      out.push(svgText.slice(lt, endPos));
      i = endPos;
      continue;
    }

    if (skippedStack.length === 0 && svgText.startsWith("<![CDATA[", lt)) {
      const cdataEnd = svgText.indexOf("]]>", lt + 9);
      const endPos = cdataEnd === -1 ? svgText.length : cdataEnd + 3;
      const inner = svgText.slice(
        lt + 9,
        cdataEnd === -1 ? svgText.length : cdataEnd,
      );
      if (!hasDangerousCssValue(inner)) {
        out.push(svgText.slice(lt, endPos));
      }
      i = endPos;
      continue;
    }

    const scanResult = scanTagCloseIndex(svgText, lt);
    if (scanResult.hasNestedLt || scanResult.gtIndex === -1) {
      if (skippedStack.length === 0) {
        out.push("&lt;");
      }
      i = lt + 1;
      continue;
    }

    const gt = scanResult.gtIndex;
    const rawInside = svgText.slice(lt + 1, gt);
    const trimmedInside = rawInside.trim();

    if (trimmedInside.startsWith("?")) {
      if (skippedStack.length === 0 && isSafeXmlDeclaration(trimmedInside)) {
        out.push(svgText.slice(lt, gt + 1));
      }
      i = gt + 1;
      continue;
    }

    if (trimmedInside.startsWith("!")) {
      if (
        trimmedInside.slice(1).trimStart().toUpperCase().startsWith("DOCTYPE")
      ) {
        const doctypeEnd = scanDoctypeEndIndex(svgText, lt);
        i = doctypeEnd + 1;
      } else {
        i = gt + 1;
      }
      continue;
    }

    const isClosing = trimmedInside.startsWith("/");
    const body = isClosing ? trimmedInside.slice(1).trimStart() : trimmedInside;
    let nameEnd = 0;
    while (nameEnd < body.length && !/[\s/>]/.test(body[nameEnd]!)) {
      nameEnd += 1;
    }
    const tagName = body.slice(0, nameEnd);
    const lowerTag = tagName.toLowerCase();
    const localLowerTag = stripXmlNamespacePrefix(lowerTag);

    if (tagName.length === 0) {
      if (skippedStack.length === 0) {
        out.push(svgText.slice(lt, gt + 1));
      }
      i = gt + 1;
      continue;
    }

    if (isClosing) {
      if (STRIPPED_SVG_ELEMENTS.has(localLowerTag)) {
        for (let idx = skippedStack.length - 1; idx >= 0; idx -= 1) {
          if (skippedStack[idx] === localLowerTag) {
            skippedStack.splice(idx);
            break;
          }
        }
      } else if (skippedStack.length === 0) {
        out.push(`</${tagName}>`);
      }
      i = gt + 1;
      continue;
    }

    const selfClosing = !isClosing && body.endsWith("/");
    const attrSlice = selfClosing
      ? body.slice(nameEnd, body.length - 1)
      : body.slice(nameEnd);

    if (STRIPPED_SVG_ELEMENTS.has(localLowerTag)) {
      if (!selfClosing) {
        skippedStack.push(localLowerTag);
      }
      i = gt + 1;
      continue;
    }

    if (skippedStack.length > 0) {
      i = gt + 1;
      continue;
    }

    const parsedAttrs = parseSvgAttributes(attrSlice);
    if (shouldStripSvgAnimationTag(localLowerTag, parsedAttrs)) {
      if (!selfClosing) {
        skippedStack.push(localLowerTag);
      }
      i = gt + 1;
      continue;
    }

    const safeAttrs: string[] = [];
    for (const attr of parsedAttrs) {
      const localAttrName = stripXmlNamespacePrefix(attr.lowerName);
      if (isEventAttributeName(localAttrName)) {
        continue;
      }
      if (
        SVG_URI_ATTRIBUTES.has(localAttrName) &&
        attr.value !== undefined &&
        isDangerousUriValue(attr.value)
      ) {
        continue;
      }
      if (
        localAttrName === "style" &&
        attr.value !== undefined &&
        hasDangerousCssValue(attr.value)
      ) {
        continue;
      }
      safeAttrs.push(attr.rawText);
    }

    const attrsSuffix = safeAttrs.length > 0 ? ` ${safeAttrs.join(" ")}` : "";
    if (localLowerTag === "style" && !selfClosing) {
      const closeInfo = findStyleClosingTag(svgText, gt + 1);
      if (closeInfo === null) {
        break;
      }
      const styleBody = svgText.slice(gt + 1, closeInfo.closeLt);
      const unwrappedBody = styleBody
        .replaceAll("<![CDATA[", "")
        .replaceAll("]]>", "");
      const sanitizedStyleBody =
        !styleBody.includes("<![CDATA[") && unwrappedBody.includes("<")
          ? sanitizeSvgContent(styleBody)
          : styleBody;
      if (
        !hasDangerousCssValue(styleBody) &&
        !hasDangerousCssValue(unwrappedBody) &&
        !hasDangerousCssValue(sanitizedStyleBody)
      ) {
        out.push(
          `<${tagName}${attrsSuffix}>${sanitizedStyleBody}</${closeInfo.closeTagName}>`,
        );
      }
      i = closeInfo.closeGt + 1;
      continue;
    }

    const closeToken = selfClosing ? "/>" : ">";
    out.push(`<${tagName}${attrsSuffix}${closeToken}`);
    i = gt + 1;
  }

  return out.join("");
}

/**
 * Sanitizes raw UTF-8 SVG bytes using `sanitizeSvgContent` and re-encodes to UTF-8.
 *
 * @param svgBytes Raw SVG file bytes.
 * @returns Sanitized UTF-8 bytes safe to serve over `kveria-media://`.
 */
export function sanitizeSvgBytes(svgBytes: Uint8Array): Uint8Array {
  const rawText = TEXT_DECODER.decode(svgBytes);
  const cleanText = sanitizeSvgContent(rawText);
  return TEXT_ENCODER.encode(cleanText);
}

/**
 * Parses a single HTTP `Range: bytes=...` header value against `totalLength`.
 * Supports `bytes=start-end`, open-ended `bytes=start-`, and suffix `bytes=-suffix`.
 *
 * @param rangeHeader Raw `Range` HTTP header value or `null`.
 * @param totalLength Total byte length of the target resource.
 * @returns Parsed range outcome (`none`, `satisfiable`, or `unsatisfiable`).
 */
export function parseHttpByteRange(
  rangeHeader: string | null | undefined,
  totalLength: number,
): ParsedByteRangeResult {
  if (rangeHeader === null || rangeHeader === undefined) {
    return { kind: "none" };
  }
  const trimmed = rangeHeader.trim();
  if (trimmed.length === 0) {
    return { kind: "unsatisfiable" };
  }
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    return { kind: "unsatisfiable" };
  }
  if (totalLength <= 0 || !Number.isSafeInteger(totalLength)) {
    return { kind: "unsatisfiable" };
  }

  const spec = trimmed.slice(6).trim();
  if (spec.length === 0 || spec.includes(",")) {
    return { kind: "unsatisfiable" };
  }

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (match === null) {
    return { kind: "unsatisfiable" };
  }

  const startStr = match[1] ?? "";
  const endStr = match[2] ?? "";
  if (startStr.length === 0 && endStr.length === 0) {
    return { kind: "unsatisfiable" };
  }

  if (startStr.length === 0) {
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, totalLength - suffix);
    return { kind: "satisfiable", start, end: totalLength - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalLength) {
    return { kind: "unsatisfiable" };
  }

  if (endStr.length === 0) {
    return { kind: "satisfiable", start, end: totalLength - 1 };
  }

  const requestedEnd = Number(endStr);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return { kind: "unsatisfiable" };
  }

  return {
    kind: "satisfiable",
    start,
    end: Math.min(requestedEnd, totalLength - 1),
  };
}

/**
 * Resolves a `SourceRef.rootUri` (`file://` URI, `$KVERIA_*` / `$HOME` token,
 * or local path) into a normalized filesystem directory path.
 *
 * @param rootUri Configured `SourceRef.rootUri` string.
 * @param env Optional environment override map.
 * @returns Normalized local directory path.
 * @throws {Error} If `rootUri` uses a remote scheme or contains NUL bytes.
 */
export function resolveMediaRootUri(
  rootUri: string,
  env: EnvMap = process.env,
): string {
  const trimmed = rootUri.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new Error("SourceRef rootUri must be non-empty without NUL bytes.");
  }
  if (trimmed.startsWith("file://")) {
    return fileURLToPath(trimmed);
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new Error(
      `Unsupported non-local SourceRef rootUri scheme: ${trimmed}`,
    );
  }

  const paths = resolveKveriaPaths(env);
  const envTokenMap: Readonly<Record<string, string>> = {
    KVERIA_VAULT_PATH: paths.defaultVaultsDir,
    KVERIA_CONFIG_PATH: paths.configHome,
    KVERIA_DATA_PATH: paths.dataHome,
    KVERIA_STATE_PATH: paths.stateHome,
    KVERIA_CACHE_PATH: paths.cacheHome,
    HOME: env.HOME ?? env.USERPROFILE ?? "/tmp",
  };

  const expanded = trimmed.replace(
    /\$(?:\{(KVERIA_VAULT_PATH|KVERIA_CONFIG_PATH|KVERIA_DATA_PATH|KVERIA_STATE_PATH|KVERIA_CACHE_PATH|HOME)\}|(KVERIA_VAULT_PATH|KVERIA_CONFIG_PATH|KVERIA_DATA_PATH|KVERIA_STATE_PATH|KVERIA_CACHE_PATH|HOME)\b)/g,
    (match, bracedName: string | undefined, bareName: string | undefined) => {
      const name = bracedName ?? bareName;
      return name !== undefined ? (envTokenMap[name] ?? match) : match;
    },
  );
  return normalize(expanded);
}

/**
 * Builds a canonical scoped `kveria-media://` URL from validated identifiers
 * and relative segments.
 *
 * @param vaultId Target Vault identifier.
 * @param sourceId Target `SourceRef` identifier inside the Vault.
 * @param relativeSegments Validated path segments relative to the `SourceRef` root.
 * @returns Canonical `kveria-media://<vaultId>/<sourceId>/<relativePath>` URL.
 */
export function buildScopedMediaUrl(
  vaultId: string,
  sourceId: string,
  relativeSegments: readonly string[],
): string {
  const encoded = relativeSegments.map((seg) => encodeURIComponent(seg));
  return `${KVERIA_MEDIA_SCHEME}://${vaultId}/${sourceId}/${encoded.join("/")}`;
}

function isContainedRealPath(realRoot: string, realTarget: string): boolean {
  const rel = relative(realRoot, realTarget);
  return (
    rel.length > 0 &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function resolveVaultFromOptions(
  vaultId: string,
  options: MediaProtocolHandlerOptions,
): VaultManifest | null {
  if (options.getActiveVault !== undefined) {
    const active = options.getActiveVault();
    if (active === null || active.id !== vaultId) {
      return null;
    }
    return active;
  }
  if (options.resolveVault !== undefined) {
    return options.resolveVault(vaultId);
  }
  if (options.manifests !== undefined) {
    return (
      options.manifests.find((manifest) => manifest.id === vaultId) ?? null
    );
  }
  return null;
}

function lookupMediaMimeType(filePath: string): MediaMimeType | null {
  const ext = extname(filePath).toLowerCase();
  if (Object.hasOwn(SAFE_MEDIA_MIME_TYPES, ext)) {
    return SAFE_MEDIA_MIME_TYPES[ext as keyof typeof SAFE_MEDIA_MIME_TYPES];
  }
  return null;
}

function parseRawMediaUrlSegments(rawUrl: string):
  | {
      readonly ok: true;
      readonly vaultId: string;
      readonly sourceId: string;
      readonly relativeSegments: readonly string[];
    }
  | { readonly ok: false; readonly reason: string } {
  if (rawUrl.includes("\0") || rawUrl.includes("\\")) {
    return {
      ok: false,
      reason: "Media URL contains forbidden control or backslash characters.",
    };
  }

  const schemePrefix = `${KVERIA_MEDIA_SCHEME}://`;
  if (!rawUrl.toLowerCase().startsWith(schemePrefix)) {
    return {
      ok: false,
      reason: `Rejected non-${KVERIA_MEDIA_SCHEME} URL scheme.`,
    };
  }

  let remainder = rawUrl.slice(schemePrefix.length);
  const queryIdx = remainder.indexOf("?");
  const hashIdx = remainder.indexOf("#");
  let cutIdx = remainder.length;
  if (queryIdx !== -1 && queryIdx < cutIdx) {
    cutIdx = queryIdx;
  }
  if (hashIdx !== -1 && hashIdx < cutIdx) {
    cutIdx = hashIdx;
  }
  remainder = remainder.slice(0, cutIdx);

  const rawParts = remainder.split("/");
  if (rawParts.length < 3) {
    return {
      ok: false,
      reason:
        "Media URL must follow kveria-media://<vaultId>/<sourceId>/<path>.",
    };
  }

  const vaultId = rawParts[0]!;
  const sourceId = rawParts[1]!;
  if (!VAULT_ID_RE.test(vaultId)) {
    return { ok: false, reason: `Invalid vaultId in media URL: ${vaultId}` };
  }
  if (!SOURCE_REF_ID_RE.test(sourceId)) {
    return { ok: false, reason: `Invalid sourceId in media URL: ${sourceId}` };
  }

  const relativeSegments: string[] = [];
  for (let i = 2; i < rawParts.length; i += 1) {
    const rawSeg = rawParts[i]!;
    if (rawSeg.length === 0) {
      return { ok: false, reason: "Media URL contains empty path segment." };
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return {
        ok: false,
        reason: "Media URL contains malformed percent-encoding.",
      };
    }
    if (
      decoded.length === 0 ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return {
        ok: false,
        reason:
          "Media URL contains forbidden path traversal or separator segment.",
      };
    }
    relativeSegments.push(decoded);
  }

  return {
    ok: true,
    vaultId,
    sourceId,
    relativeSegments,
  };
}

interface ResolvedMediaFile {
  readonly vaultId: string;
  readonly source: SourceRef;
  readonly realRoot: string;
  readonly realTarget: string;
  readonly relativeSegments: readonly string[];
  readonly mimeType: MediaMimeType;
}

type MediaResolutionOutcome =
  | { readonly ok: true; readonly file: ResolvedMediaFile }
  | { readonly ok: false; readonly status: 403 | 404; readonly reason: string };

function resolveScopedMediaFile(
  vaultId: string,
  sourceId: string,
  relativeSegments: readonly string[],
  options: MediaProtocolHandlerOptions,
): MediaResolutionOutcome {
  const manifest = resolveVaultFromOptions(vaultId, options);
  if (manifest === null) {
    return {
      ok: false,
      status: 403,
      reason: `Vault "${vaultId}" is not active or registered.`,
    };
  }

  const source = manifest.sources.find((entry) => entry.id === sourceId);
  if (source === undefined) {
    return {
      ok: false,
      status: 403,
      reason: `SourceRef "${sourceId}" is not registered in Vault "${vaultId}".`,
    };
  }

  let resolvedRoot: string;
  try {
    resolvedRoot =
      options.rootResolver !== undefined
        ? options.rootResolver(source.rootUri)
        : resolveMediaRootUri(source.rootUri, options.env);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, status: 403, reason: msg };
  }

  let realRoot: string;
  try {
    realRoot = realpathSync(resolvedRoot);
    if (!statSync(realRoot).isDirectory()) {
      return {
        ok: false,
        status: 403,
        reason: `SourceRef "${sourceId}" root is not a directory.`,
      };
    }
  } catch {
    return {
      ok: false,
      status: 404,
      reason: `SourceRef "${sourceId}" root directory is unavailable.`,
    };
  }

  const candidatePath = resolve(realRoot, ...relativeSegments);
  if (!isContainedRealPath(realRoot, candidatePath)) {
    return {
      ok: false,
      status: 403,
      reason: "Resolved media path escapes SourceRef root.",
    };
  }

  try {
    lstatSync(candidatePath);
  } catch {
    return {
      ok: false,
      status: 404,
      reason: "Media file does not exist.",
    };
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(candidatePath);
  } catch {
    return {
      ok: false,
      status: 404,
      reason: "Media file target could not be resolved.",
    };
  }

  if (!isContainedRealPath(realRoot, realTarget)) {
    return {
      ok: false,
      status: 403,
      reason: "Symbolic link target escapes SourceRef root.",
    };
  }

  let targetStat: ReturnType<typeof statSync>;
  try {
    targetStat = statSync(realTarget);
  } catch {
    return { ok: false, status: 404, reason: "Media file does not exist." };
  }

  if (!targetStat.isFile()) {
    return {
      ok: false,
      status: 403,
      reason: "Media target must be a regular file.",
    };
  }

  const mimeType = lookupMediaMimeType(realTarget);
  if (mimeType === null) {
    return {
      ok: false,
      status: 403,
      reason: "Media file extension is not in the safe MIME allowlist.",
    };
  }

  return {
    ok: true,
    file: {
      vaultId,
      source,
      realRoot,
      realTarget,
      relativeSegments,
      mimeType,
    },
  };
}

function assertSafePlainObject(
  value: unknown,
  channel: string,
  active: WeakSet<object> = new WeakSet<object>(),
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `IPC channel "${channel}" requires a plain object payload.`,
      channel,
    );
  }

  const checkGraph = (node: unknown): void => {
    if (node === null || typeof node !== "object") {
      return;
    }
    if (active.has(node)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "IPC payload contains a cyclic object reference.",
        channel,
      );
    }
    active.add(node);
    try {
      if (Array.isArray(node)) {
        for (const item of node) {
          checkGraph(item);
        }
        return;
      }
      const proto = Object.getPrototypeOf(node) as object | null;
      if (proto !== Object.prototype && proto !== null) {
        throw new IpcProtocolError(
          "PROTOTYPE_POLLUTION_REJECTED",
          "IPC payload contains a non-plain object prototype.",
          channel,
        );
      }
      for (const key of Object.getOwnPropertyNames(node)) {
        if (FORBIDDEN_PROTO_KEYS.has(key)) {
          throw new IpcProtocolError(
            "PROTOTYPE_POLLUTION_REJECTED",
            `IPC payload contains forbidden key "${key}".`,
            channel,
          );
        }
        checkGraph((node as Record<string, unknown>)[key]);
      }
    } finally {
      active.delete(node);
    }
  };

  checkGraph(value);
  return value as Record<string, unknown>;
}

function parseNormalizedBbox(
  raw: unknown,
  channel: string,
): readonly [number, number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 4) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "bbox must be a 4-element tuple [x, y, width, height].",
      channel,
    );
  }
  const [x, y, width, height] = raw as unknown[];
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "bbox coordinates must be finite numbers.",
      channel,
    );
  }
  if (x < 0 || x > 1 || y < 0 || y > 1 || width <= 0 || height <= 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Normalized bbox must satisfy 0 <= x,y <= 1 and width,height > 0.",
      channel,
    );
  }
  if (x + width > 1 || y + height > 1) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Normalized bbox must satisfy x + width <= 1 and y + height <= 1.",
      channel,
    );
  }
  return [x, y, width, height];
}

function parsePixelBounds(raw: unknown, channel: string): PixelRegionBounds {
  const record = assertSafePlainObject(raw, channel);
  const { x, y, width, height, imageWidth, imageHeight } = record;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "pixelBounds x, y, width, height must be finite numbers.",
      channel,
    );
  }
  if (x < 0 || y < 0 || width <= 0 || height <= 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "pixelBounds must satisfy x,y >= 0 and width,height > 0.",
      channel,
    );
  }

  let validatedImageWidth: number | undefined;
  let validatedImageHeight: number | undefined;
  if (imageWidth !== undefined) {
    if (
      typeof imageWidth !== "number" ||
      !Number.isFinite(imageWidth) ||
      imageWidth <= 0
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "pixelBounds.imageWidth must be a positive finite number.",
        channel,
      );
    }
    if (x + width > imageWidth) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "pixelBounds x + width exceeds imageWidth.",
        channel,
      );
    }
    validatedImageWidth = imageWidth;
  }
  if (imageHeight !== undefined) {
    if (
      typeof imageHeight !== "number" ||
      !Number.isFinite(imageHeight) ||
      imageHeight <= 0
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "pixelBounds.imageHeight must be a positive finite number.",
        channel,
      );
    }
    if (y + height > imageHeight) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "pixelBounds y + height exceeds imageHeight.",
        channel,
      );
    }
    validatedImageHeight = imageHeight;
  }

  return {
    x,
    y,
    width,
    height,
    ...(validatedImageWidth !== undefined
      ? { imageWidth: validatedImageWidth }
      : {}),
    ...(validatedImageHeight !== undefined
      ? { imageHeight: validatedImageHeight }
      : {}),
  };
}

function parseRelativeMediaSegments(
  rawPath: string,
  channel: string,
): readonly string[] {
  if (
    rawPath.includes("\0") ||
    rawPath.includes("\\") ||
    rawPath.startsWith("/") ||
    /^[a-zA-Z]:/.test(rawPath)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `relativePath must stay relative without leading slash or backslashes: "${rawPath}".`,
      channel,
    );
  }
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "relativePath must be a non-empty string.",
      channel,
    );
  }
  const parts = trimmed.split("/");
  const segments: string[] = [];
  for (const part of parts) {
    if (part.length === 0 || part === "." || part === "..") {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `relativePath contains forbidden traversal or empty segment: "${rawPath}".`,
        channel,
      );
    }
    segments.push(part);
  }
  return segments;
}

/**
 * Validates an untrusted `kveria:media:resolveRegion` payload, enforcing
 * identifier syntax, traversal-free relative paths, positive integer `page`,
 * and `[0, 1]` normalized `bbox` / pixel-bound invariants.
 *
 * @param payload Raw request object from IPC or caller.
 * @returns Validated `ResolveMediaRegionRequest`.
 * @throws {IpcProtocolError} If payload shape, identifiers, paths, or bounds are invalid.
 */
export function validateMediaResolveRegionRequest(
  payload: unknown,
): ResolveMediaRegionRequest {
  const channel = MEDIA_RESOLVE_REGION_CHANNEL;
  const record = assertSafePlainObject(payload, channel);

  if (typeof record.vaultId !== "string" || !VAULT_ID_RE.test(record.vaultId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vaultId: ${String(record.vaultId)}.`,
      channel,
    );
  }
  if (
    typeof record.sourceId !== "string" ||
    !SOURCE_REF_ID_RE.test(record.sourceId)
  ) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid sourceId: ${String(record.sourceId)}.`,
      channel,
    );
  }
  if (typeof record.relativePath !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "relativePath must be a string.",
      channel,
    );
  }
  parseRelativeMediaSegments(record.relativePath, channel);

  let page: number | undefined;
  if (record.page !== undefined) {
    if (
      typeof record.page !== "number" ||
      !Number.isInteger(record.page) ||
      record.page < 1
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "page must be a positive integer (>= 1).",
        channel,
      );
    }
    page = record.page;
  }

  let anchorObj: Record<string, unknown> | undefined;
  let validatedAnchor: Partial<VisualRegionAnchor> | undefined;
  if (record.anchor !== undefined) {
    anchorObj = assertSafePlainObject(record.anchor, channel);
    let pageIndex: number | undefined;
    if (anchorObj.pageIndex !== undefined) {
      if (
        typeof anchorObj.pageIndex !== "number" ||
        !Number.isInteger(anchorObj.pageIndex) ||
        anchorObj.pageIndex < 0
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "anchor.pageIndex must be a non-negative integer.",
          channel,
        );
      }
      pageIndex = anchorObj.pageIndex;
    }

    if (
      page !== undefined &&
      pageIndex !== undefined &&
      page !== pageIndex + 1
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `page (${page}) conflicts with anchor.pageIndex (${pageIndex}).`,
        channel,
      );
    }

    let spreadSide: VisualRegionAnchor["spreadSide"] | undefined;
    if (anchorObj.spreadSide !== undefined) {
      if (
        typeof anchorObj.spreadSide !== "string" ||
        !VALID_SPREAD_SIDES.has(anchorObj.spreadSide)
      ) {
        const desc =
          typeof anchorObj.spreadSide === "string"
            ? anchorObj.spreadSide
            : typeof anchorObj.spreadSide;
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Invalid anchor.spreadSide: ${desc}.`,
          channel,
        );
      }
      spreadSide = anchorObj.spreadSide as VisualRegionAnchor["spreadSide"];
    }

    let regionKind: VisualRegionKind | undefined;
    if (anchorObj.regionKind !== undefined) {
      if (
        typeof anchorObj.regionKind !== "string" ||
        !VALID_REGION_KINDS.has(anchorObj.regionKind)
      ) {
        const desc =
          typeof anchorObj.regionKind === "string"
            ? anchorObj.regionKind
            : typeof anchorObj.regionKind;
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Invalid anchor.regionKind: ${desc}.`,
          channel,
        );
      }
      regionKind = anchorObj.regionKind as VisualRegionKind;
    }

    let readingOrderIndex: number | undefined;
    if (anchorObj.readingOrderIndex !== undefined) {
      if (
        typeof anchorObj.readingOrderIndex !== "number" ||
        !Number.isInteger(anchorObj.readingOrderIndex) ||
        anchorObj.readingOrderIndex < 0
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "anchor.readingOrderIndex must be a non-negative integer.",
          channel,
        );
      }
      readingOrderIndex = anchorObj.readingOrderIndex;
    }

    const validateOptHex = (
      val: unknown,
      field: string,
    ): string | undefined => {
      if (val === undefined) {
        return undefined;
      }
      if (typeof val !== "string" || !SHA256_HEX_RE.test(val)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `anchor.${field} must be a 64-character SHA-256 hex digest.`,
          channel,
        );
      }
      return val.toLowerCase();
    };

    const validateOptStr = (
      val: unknown,
      field: string,
    ): string | undefined => {
      if (val === undefined) {
        return undefined;
      }
      if (typeof val !== "string" || val.trim().length === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `anchor.${field} must be a non-empty string.`,
          channel,
        );
      }
      return val.trim();
    };

    const assetSha256 = validateOptHex(anchorObj.assetSha256, "assetSha256");
    const regionSha256 = validateOptHex(anchorObj.regionSha256, "regionSha256");
    const panelId = validateOptStr(anchorObj.panelId, "panelId");
    const extractorId = validateOptStr(anchorObj.extractorId, "extractorId");
    const extractorVersion = validateOptStr(
      anchorObj.extractorVersion,
      "extractorVersion",
    );
    const anchorBbox =
      anchorObj.bbox !== undefined
        ? parseNormalizedBbox(anchorObj.bbox, channel)
        : undefined;

    validatedAnchor = {
      ...(pageIndex !== undefined ? { pageIndex } : {}),
      ...(spreadSide !== undefined ? { spreadSide } : {}),
      ...(panelId !== undefined ? { panelId } : {}),
      ...(readingOrderIndex !== undefined ? { readingOrderIndex } : {}),
      ...(anchorBbox !== undefined ? { bbox: anchorBbox } : {}),
      ...(regionSha256 !== undefined ? { regionSha256 } : {}),
      ...(regionKind !== undefined ? { regionKind } : {}),
      ...(assetSha256 !== undefined ? { assetSha256 } : {}),
      ...(extractorId !== undefined ? { extractorId } : {}),
      ...(extractorVersion !== undefined ? { extractorVersion } : {}),
    };
  }

  const bbox =
    record.bbox !== undefined
      ? parseNormalizedBbox(record.bbox, channel)
      : validatedAnchor?.bbox;

  const pixelBounds =
    record.pixelBounds !== undefined
      ? parsePixelBounds(record.pixelBounds, channel)
      : undefined;

  if (bbox === undefined && pixelBounds === undefined) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Either normalized bbox or pixelBounds must be provided.",
      channel,
    );
  }

  return {
    vaultId: record.vaultId,
    sourceId: record.sourceId,
    relativePath: record.relativePath.trim(),
    ...(page !== undefined ? { page } : {}),
    ...(bbox !== undefined ? { bbox } : {}),
    ...(pixelBounds !== undefined ? { pixelBounds } : {}),
    ...(validatedAnchor !== undefined ? { anchor: validatedAnchor } : {}),
  };
}

/**
 * Resolves a `VisualRegionAnchor` / region query against registered Vault
 * `SourceRef` roots, validating confinement, media type, and spatial bounds,
 * and returning a canonical scoped `kveria-media://` URL.
 *
 * @param payload Region resolution request (validated via `validateMediaResolveRegionRequest`).
 * @param options Active/registered Vault and `SourceRef` resolution options.
 * @returns Canonical `kveria-media://` URL and validated anchor metadata.
 * @throws {IpcProtocolError} On invalid bounds, disallowed media, missing file, or Vault scope violation.
 */
export function resolveMediaRegion(
  payload: unknown,
  options: MediaProtocolHandlerOptions,
): ResolvedMediaRegionResult {
  const channel = MEDIA_RESOLVE_REGION_CHANNEL;
  const req = validateMediaResolveRegionRequest(payload);
  const relativeSegments = parseRelativeMediaSegments(
    req.relativePath,
    channel,
  );

  const outcome = resolveScopedMediaFile(
    req.vaultId,
    req.sourceId,
    relativeSegments,
    options,
  );
  if (!outcome.ok) {
    throw new IpcProtocolError(
      outcome.status === 403 ? "VAULT_SCOPE_VIOLATION" : "SOURCE_NOT_FOUND",
      outcome.reason,
      channel,
    );
  }

  const effectivePage =
    req.page ??
    (req.anchor?.pageIndex !== undefined ? req.anchor.pageIndex + 1 : 1);
  const effectivePageIndex = effectivePage - 1;

  let normalizedBbox = req.bbox;
  if (
    normalizedBbox === undefined &&
    req.pixelBounds?.imageWidth !== undefined &&
    req.pixelBounds.imageHeight !== undefined
  ) {
    normalizedBbox = parseNormalizedBbox(
      [
        req.pixelBounds.x / req.pixelBounds.imageWidth,
        req.pixelBounds.y / req.pixelBounds.imageHeight,
        req.pixelBounds.width / req.pixelBounds.imageWidth,
        req.pixelBounds.height / req.pixelBounds.imageHeight,
      ],
      channel,
    );
  }

  const url = buildScopedMediaUrl(
    req.vaultId,
    req.sourceId,
    outcome.file.relativeSegments,
  );
  const regionParams = [`page=${effectivePage}`];
  if (normalizedBbox !== undefined) {
    regionParams.push(`bbox=${normalizedBbox.join(",")}`);
  }
  const regionUrl = `${url}#${regionParams.join("&")}`;

  return {
    url,
    regionUrl,
    vaultId: req.vaultId,
    sourceId: req.sourceId,
    relativePath: outcome.file.relativeSegments.join("/"),
    mimeType: outcome.file.mimeType,
    anchor: {
      page: effectivePage,
      pageIndex: effectivePageIndex,
      ...(normalizedBbox !== undefined ? { bbox: normalizedBbox } : {}),
      ...(req.pixelBounds !== undefined
        ? { pixelBounds: req.pixelBounds }
        : {}),
      ...(req.anchor?.spreadSide !== undefined
        ? { spreadSide: req.anchor.spreadSide }
        : {}),
      ...(req.anchor?.panelId !== undefined
        ? { panelId: req.anchor.panelId }
        : {}),
      ...(req.anchor?.readingOrderIndex !== undefined
        ? { readingOrderIndex: req.anchor.readingOrderIndex }
        : {}),
      ...(req.anchor?.regionKind !== undefined
        ? { regionKind: req.anchor.regionKind }
        : {}),
      ...(req.anchor?.assetSha256 !== undefined
        ? { assetSha256: req.anchor.assetSha256 }
        : {}),
      ...(req.anchor?.regionSha256 !== undefined
        ? { regionSha256: req.anchor.regionSha256 }
        : {}),
      ...(req.anchor?.extractorId !== undefined
        ? { extractorId: req.anchor.extractorId }
        : {}),
      ...(req.anchor?.extractorVersion !== undefined
        ? { extractorVersion: req.anchor.extractorVersion }
        : {}),
    },
  };
}

/**
 * Creates a dependency-injected `kveria-media://` handler that strictly confines
 * media reads to verified `SourceRef` roots, sanitizes SVG payloads against XSS,
 * and serves HTTP `206` / `416` byte ranges.
 *
 * @param options Active/registered Vault scope and `SourceRef` root resolution options.
 * @returns `MediaProtocolHandler` supporting `handleRequest` and `resolveRegion`.
 */
export function createMediaProtocolHandler(
  options: MediaProtocolHandlerOptions,
): MediaProtocolHandler {
  const handleRequestSync = (request: Request | string): Response => {
    const rawUrl = typeof request === "string" ? request : request.url;
    const method =
      typeof request === "string" ? "GET" : request.method.toUpperCase();

    if (method !== "GET" && method !== "HEAD") {
      return createErrorResponse(405, "Method Not Allowed", {
        Allow: "GET, HEAD",
      });
    }

    const parsed = parseRawMediaUrlSegments(rawUrl);
    if (!parsed.ok) {
      return createErrorResponse(403, parsed.reason);
    }

    const resolution = resolveScopedMediaFile(
      parsed.vaultId,
      parsed.sourceId,
      parsed.relativeSegments,
      options,
    );
    if (!resolution.ok) {
      return createErrorResponse(resolution.status, resolution.reason);
    }

    const rawBytes = new Uint8Array(readFileSync(resolution.file.realTarget));
    const payloadBytes =
      resolution.file.mimeType === "image/svg+xml"
        ? sanitizeSvgBytes(rawBytes)
        : rawBytes;
    const totalLength = payloadBytes.byteLength;

    const rangeHeader =
      typeof request === "string" ? null : request.headers.get("range");
    const parsedRange = parseHttpByteRange(rangeHeader, totalLength);

    if (parsedRange.kind === "unsatisfiable") {
      return createErrorResponse(416, "Range Not Satisfiable", {
        "Content-Range": `bytes */${totalLength}`,
        "Accept-Ranges": "bytes",
      });
    }

    if (parsedRange.kind === "satisfiable") {
      const { start, end } = parsedRange;
      const slice = payloadBytes.subarray(start, end + 1);
      const body = method === "HEAD" ? null : new Uint8Array(slice);
      return new Response(body, {
        status: 206,
        headers: {
          "Content-Type": resolution.file.mimeType,
          "Content-Range": `bytes ${start}-${end}/${totalLength}`,
          "Content-Length": String(slice.byteLength),
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const body = method === "HEAD" ? null : new Uint8Array(payloadBytes);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": resolution.file.mimeType,
        "Content-Length": String(totalLength),
        "Accept-Ranges": "bytes",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  };

  return {
    scheme: KVERIA_MEDIA_SCHEME,
    handleRequest: (request: Request | string): Promise<Response> =>
      Promise.resolve(handleRequestSync(request)),
    resolveRegion: (payload: unknown) => resolveMediaRegion(payload, options),
  };
}

/**
 * Creates an Electron `ipcMain.handle` listener for `kveria:media:resolveRegion`.
 *
 * @param options Active/registered Vault scope and `SourceRef` resolution options.
 * @returns Schema-validating IPC handler returning `ResolvedMediaRegionResult`.
 */
export function createMediaResolveRegionIpcHandler(
  options: MediaProtocolHandlerOptions,
): IpcMainInvokeHandler {
  return (_event, payload) => resolveMediaRegion(payload, options);
}

/**
 * Registers the `kveria-media://` custom protocol handler on an Electron
 * `protocol`-compatible interface (real Electron `protocol` or unit-test mock)
 * and returns an idempotent cleanup callback.
 *
 * @param protocol Electron `protocol` module or test stub.
 * @param handlerOrOptions Pre-built `MediaProtocolHandler` or handler options.
 * @returns Cleanup callback calling `protocol.unhandle("kveria-media")` when available.
 */
export function registerMediaProtocol(
  protocol: ElectronProtocolLike,
  handlerOrOptions: MediaProtocolHandler | MediaProtocolHandlerOptions,
): () => void {
  const handler =
    "handleRequest" in handlerOrOptions
      ? handlerOrOptions
      : createMediaProtocolHandler(handlerOrOptions);

  protocol.handle(KVERIA_MEDIA_SCHEME, (request) =>
    handler.handleRequest(request),
  );

  let unregistered = false;
  return () => {
    if (unregistered) {
      return;
    }
    unregistered = true;
    protocol.unhandle?.(KVERIA_MEDIA_SCHEME);
  };
}
