import { createHash } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { extname, join, sep } from "node:path";
import { sanitizeSvgBytes } from "@kveria/core";
import { MAX_PLUGIN_CANVAS_NODE_RENDERER_BYTES } from "@kveria/desktop-ipc";
import type {
  ElectronCustomSchemePrivileges,
  ElectronProtocolLike,
} from "./media-protocol.ts";

/** Dedicated custom scheme serving verified sandboxed plugin Canvas renderer assets. */
export const KVERIA_PLUGIN_ASSET_SCHEME = "kveria-plugin-asset" as const;

/** Electron scheme privileges enabling standard secure URL origins for plugin assets. */
export const KVERIA_PLUGIN_ASSET_SCHEME_PRIVILEGES: ElectronCustomSchemePrivileges =
  {
    standard: true,
    secure: true,
    supportFetchAPI: false,
    corsEnabled: false,
    stream: false,
  };

/** Maximum byte size for the installed package `CHECKSUMS.sha256` manifest (512 KiB). */
export const MAX_PLUGIN_ASSET_CHECKSUMS_BYTES = 512 * 1024;

const PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const NODE_TYPE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const CHECKSUM_LINE_RE = /^([0-9a-fA-F]{64}) {2}(.+)$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/;

const MAX_URL_LENGTH = 2048;
const MAX_RELATIVE_PATH_LENGTH = 512;

const ASSET_MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

const ENTRY_EXTENSIONS: ReadonlySet<string> = new Set([".html", ".htm"]);

/** Structured fail-closed error category emitted by plugin asset verification. */
export type PluginAssetErrorCode =
  "INVALID_URL" | "NOT_FOUND" | "UNSAFE_CONTENT" | "LIMIT_EXCEEDED";

/** Typed plugin asset verification error mapped by IPC and protocol callers. */
export class PluginAssetError extends Error {
  readonly code: PluginAssetErrorCode;

  constructor(code: PluginAssetErrorCode, message: string) {
    super(message);
    this.name = "PluginAssetError";
    this.code = code;
  }
}

/** Active sandboxed renderer package context resolved by the desktop host. */
export interface PluginCanvasNodeRendererAssetContext {
  readonly pluginId: string;
  readonly pluginVersion: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly entry: string;
  readonly sha256: string;
  readonly installDir: string;
  readonly checksumsSha256: string;
}

/** Parsed and validated `kveria-plugin-asset://` renderer asset URL. */
export interface ParsedPluginCanvasNodeRendererAssetUrl {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly relativePath: string;
  readonly relativeSegments: readonly string[];
}

/** Result of strict plugin asset URL parsing. */
export type PluginCanvasNodeRendererAssetUrlParseResult =
  | {
      readonly ok: true;
      readonly value: ParsedPluginCanvasNodeRendererAssetUrl;
    }
  | { readonly ok: false; readonly reason: string };

/** Options controlling bounded verification of one package asset. */
export interface VerifyPluginAssetOptions {
  readonly maxAssetBytes?: number;
  readonly maxChecksumsBytes?: number;
}

/** Verified bytes and metadata for one confined plugin package asset. */
export interface VerifiedPluginCanvasNodeRendererAsset {
  readonly relativePath: string;
  readonly relativeSegments: readonly string[];
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly mimeType: string;
  readonly isEntry: boolean;
}

/** Options accepted by `createPluginAssetProtocolHandler`. */
export interface PluginAssetProtocolHandlerOptions {
  readonly resolveRenderer: (request: {
    readonly pluginId: string;
    readonly nodeType: string;
    readonly typeVersion: number;
  }) =>
    | PluginCanvasNodeRendererAssetContext
    | null
    | Promise<PluginCanvasNodeRendererAssetContext | null>;
  readonly maxAssetBytes?: number;
  readonly maxChecksumsBytes?: number;
}

/** Scoped `kveria-plugin-asset://` request handler. */
export interface PluginAssetProtocolHandler {
  readonly scheme: typeof KVERIA_PLUGIN_ASSET_SCHEME;
  handleRequest(request: Request | string): Promise<Response>;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isValidTypeVersion(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 100_000;
}

function validateRelativeAssetSegments(
  segments: readonly string[],
): readonly string[] {
  if (segments.length === 0) {
    throw new PluginAssetError(
      "INVALID_URL",
      "Plugin asset path must include at least one segment.",
    );
  }
  let totalLength = 0;
  const validated: string[] = [];
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment.length > 255 ||
      segment === "." ||
      segment === ".." ||
      segment.includes("/") ||
      segment.includes("\\") ||
      segment.includes("\0") ||
      /[\u0000-\u001f\u007f]/.test(segment)
    ) {
      throw new PluginAssetError(
        "INVALID_URL",
        "Plugin asset path contains an unsafe segment.",
      );
    }
    totalLength += segment.length + 1;
    if (totalLength > MAX_RELATIVE_PATH_LENGTH) {
      throw new PluginAssetError(
        "INVALID_URL",
        "Plugin asset path exceeds the maximum length.",
      );
    }
    validated.push(segment);
  }
  return validated;
}

function encodeAssetPath(relativePath: string): string {
  const segments = validateRelativeAssetSegments(relativePath.split("/"));
  return segments.map((segment) => encodeURIComponent(segment)).join("/");
}

/**
 * Builds the canonical base URL prefix for one active sandboxed Canvas renderer.
 * Relative assets referenced by the entry document resolve under this prefix.
 *
 * @param pluginId Active reverse-DNS plugin identifier.
 * @param nodeType Canvas node type owning the sandboxed renderer.
 * @param typeVersion Canvas node type version.
 * @returns Canonical trailing-slash `kveria-plugin-asset://` base URL.
 * @throws {Error} If any identifier or version is invalid.
 */
export function buildPluginCanvasNodeRendererAssetBaseUrl(
  pluginId: string,
  nodeType: string,
  typeVersion: number,
): string {
  if (!PLUGIN_ID_RE.test(pluginId)) {
    throw new Error(`Invalid plugin identifier: ${pluginId}`);
  }
  if (!NODE_TYPE_RE.test(nodeType)) {
    throw new Error(`Invalid Canvas node type: ${nodeType}`);
  }
  if (!isValidTypeVersion(typeVersion)) {
    throw new Error(`Invalid Canvas node type version: ${typeVersion}`);
  }
  return `${KVERIA_PLUGIN_ASSET_SCHEME}://${pluginId}/${encodeURIComponent(nodeType)}/${typeVersion}/`;
}

/**
 * Builds a canonical `kveria-plugin-asset://` URL for one confined package asset.
 *
 * @param pluginId Active reverse-DNS plugin identifier.
 * @param nodeType Canvas node type owning the sandboxed renderer.
 * @param typeVersion Canvas node type version.
 * @param relativePath Safe package-relative POSIX asset path.
 * @returns Canonical scheme URL resolving only through the verified protocol handler.
 * @throws {Error} If identifiers, version, or asset path segments are invalid.
 */
export function buildPluginCanvasNodeRendererAssetUrl(
  pluginId: string,
  nodeType: string,
  typeVersion: number,
  relativePath: string,
): string {
  const base = buildPluginCanvasNodeRendererAssetBaseUrl(
    pluginId,
    nodeType,
    typeVersion,
  );
  return `${base}${encodeAssetPath(relativePath)}`;
}

/**
 * Strictly parses a `kveria-plugin-asset://` URL into plugin, node descriptor,
 * and confined relative asset segments, rejecting credentials, ports, queries,
 * fragments, encoded traversal, and malformed segments.
 *
 * @param rawUrl Candidate scheme URL.
 * @returns Parsed value or a fail-closed reason string.
 */
export function parsePluginCanvasNodeRendererAssetUrl(
  rawUrl: string,
): PluginCanvasNodeRendererAssetUrlParseResult {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    rawUrl !== rawUrl.trim() ||
    rawUrl.includes("\\") ||
    rawUrl.includes("\0") ||
    /%(?:2e|2E)/.test(rawUrl) ||
    /(?:^|\/)\.\.?(?:\/|#|\?|$)/.test(rawUrl)
  ) {
    return { ok: false, reason: "Malformed plugin asset URL." };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Malformed plugin asset URL." };
  }
  if (parsed.protocol !== `${KVERIA_PLUGIN_ASSET_SCHEME}:`) {
    return { ok: false, reason: "Unsupported plugin asset URL scheme." };
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !PLUGIN_ID_RE.test(parsed.hostname)
  ) {
    return {
      ok: false,
      reason: "Plugin asset URL contains forbidden components.",
    };
  }
  const rawSegments = parsed.pathname.split("/");
  if (rawSegments.length < 4 || rawSegments[0] !== "") {
    return { ok: false, reason: "Plugin asset URL path is incomplete." };
  }
  const decoded: string[] = [];
  for (let index = 1; index < rawSegments.length; index += 1) {
    const rawSegment = rawSegments[index] ?? "";
    if (rawSegment.length === 0) {
      return {
        ok: false,
        reason: "Plugin asset URL contains an empty segment.",
      };
    }
    try {
      decoded.push(decodeURIComponent(rawSegment));
    } catch {
      return {
        ok: false,
        reason: "Plugin asset URL contains malformed percent-encoding.",
      };
    }
  }
  const encodedNodeType = decoded[0] ?? "";
  const rawVersion = decoded[1] ?? "";
  if (!NODE_TYPE_RE.test(encodedNodeType)) {
    return { ok: false, reason: "Plugin asset URL has an invalid node type." };
  }
  if (!/^[1-9][0-9]{0,5}$/.test(rawVersion)) {
    return {
      ok: false,
      reason: "Plugin asset URL has an invalid type version.",
    };
  }
  const typeVersion = Number.parseInt(rawVersion, 10);
  if (!isValidTypeVersion(typeVersion)) {
    return {
      ok: false,
      reason: "Plugin asset URL has an invalid type version.",
    };
  }
  let relativeSegments: readonly string[];
  try {
    relativeSegments = validateRelativeAssetSegments(decoded.slice(2));
  } catch (error: unknown) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "Invalid asset path.",
    };
  }
  return {
    ok: true,
    value: {
      pluginId: parsed.hostname,
      nodeType: encodedNodeType,
      typeVersion,
      relativePath: relativeSegments.join("/"),
      relativeSegments,
    },
  };
}

function parseChecksumsManifest(rawContent: string): Map<string, string> {
  const checksums = new Map<string, string>();
  const lines = rawContent.split(/\r?\n/);
  for (const line of lines) {
    if (line.length === 0) {
      continue;
    }
    const match = CHECKSUM_LINE_RE.exec(line);
    if (match === null) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin package CHECKSUMS.sha256 is malformed.",
      );
    }
    const digest = (match[1] ?? "").toLowerCase();
    const relativePath = match[2] ?? "";
    try {
      validateRelativeAssetSegments(relativePath.split("/"));
    } catch {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin package CHECKSUMS.sha256 contains an unsafe path.",
      );
    }
    if (checksums.has(relativePath)) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin package CHECKSUMS.sha256 contains a duplicate path.",
      );
    }
    checksums.set(relativePath, digest);
  }
  return checksums;
}

function readConfinedPackageFile(
  installRoot: string,
  relativeSegments: readonly string[],
  maxBytes: number,
): Uint8Array {
  let cursor = installRoot;
  for (let index = 0; index < relativeSegments.length; index += 1) {
    const segment = relativeSegments[index]!;
    cursor = join(cursor, segment);
    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(cursor);
    } catch {
      throw new PluginAssetError(
        "NOT_FOUND",
        "Plugin asset is missing from the installed package.",
      );
    }
    if (stat.isSymbolicLink()) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin asset must not traverse symbolic links.",
      );
    }
    const isLast = index === relativeSegments.length - 1;
    if (!isLast && !stat.isDirectory()) {
      throw new PluginAssetError(
        "NOT_FOUND",
        "Plugin asset directory is missing from the installed package.",
      );
    }
    if (isLast && !stat.isFile()) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin asset must be a regular file.",
      );
    }
  }
  let canonicalPath: string;
  try {
    canonicalPath = realpathSync(cursor);
  } catch {
    throw new PluginAssetError(
      "NOT_FOUND",
      "Plugin asset is unavailable from the installed package.",
    );
  }
  if (!canonicalPath.startsWith(`${installRoot}${sep}`)) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin asset escapes the installed plugin package.",
    );
  }
  const openFlags =
    fsConstants.O_RDONLY |
    (typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0);
  let fd: number;
  try {
    fd = openSync(canonicalPath, openFlags);
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code?: unknown }).code)
        : "";
    if (code === "ELOOP") {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin asset must not traverse symbolic links.",
      );
    }
    throw new PluginAssetError(
      "NOT_FOUND",
      "Plugin asset is unavailable from the installed package.",
    );
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin asset must be a regular file.",
      );
    }
    if (stat.size > maxBytes) {
      throw new PluginAssetError(
        "LIMIT_EXCEEDED",
        `Plugin asset exceeds the ${maxBytes}-byte limit.`,
      );
    }
    const buffer = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const bytesRead = readSync(
        fd,
        buffer,
        offset,
        stat.size - offset,
        offset,
      );
      if (bytesRead <= 0) {
        break;
      }
      offset += bytesRead;
    }
    return new Uint8Array(buffer.subarray(0, offset));
  } finally {
    closeSync(fd);
  }
}

function assertValidAssetContext(
  context: PluginCanvasNodeRendererAssetContext,
): {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly entry: string;
  readonly entrySegments: readonly string[];
  readonly sha256: string;
  readonly checksumsSha256: string;
  readonly installRoot: string;
} {
  if (
    !PLUGIN_ID_RE.test(context.pluginId) ||
    !SEMVER_RE.test(context.pluginVersion) ||
    !NODE_TYPE_RE.test(context.nodeType) ||
    !isValidTypeVersion(context.typeVersion) ||
    typeof context.entry !== "string" ||
    context.entry.length === 0 ||
    context.entry.length > MAX_RELATIVE_PATH_LENGTH ||
    !ENTRY_EXTENSIONS.has(extname(context.entry).toLowerCase()) ||
    !SHA256_HEX_RE.test(context.sha256.toLowerCase()) ||
    !SHA256_HEX_RE.test(context.checksumsSha256.toLowerCase())
  ) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin Canvas renderer asset context is invalid.",
    );
  }
  let entrySegments: readonly string[];
  try {
    entrySegments = validateRelativeAssetSegments(context.entry.split("/"));
  } catch {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin Canvas renderer entry path is invalid.",
    );
  }
  let installRoot: string;
  try {
    const lstat = lstatSync(context.installDir);
    if (lstat.isSymbolicLink() || !statSync(context.installDir).isDirectory()) {
      throw new Error("unsafe install root");
    }
    installRoot = realpathSync(context.installDir);
  } catch {
    throw new PluginAssetError(
      "NOT_FOUND",
      "Installed plugin package directory is unavailable.",
    );
  }
  return {
    pluginId: context.pluginId,
    nodeType: context.nodeType,
    typeVersion: context.typeVersion,
    entry: context.entry,
    entrySegments,
    sha256: context.sha256.toLowerCase(),
    checksumsSha256: context.checksumsSha256.toLowerCase(),
    installRoot,
  };
}

/**
 * Verifies one package-relative asset against confinement, symlink, size,
 * package `CHECKSUMS.sha256` integrity, and (for the entry document) the
 * renderer descriptor's pinned SHA-256 digest before reading bytes.
 *
 * Time Complexity: O(F + B), where F is checksum entries and B is asset bytes.
 * Space Complexity: O(B).
 *
 * @param context Active sandboxed renderer package context.
 * @param relativePath Package-relative POSIX asset path.
 * @param options Optional byte ceilings.
 * @returns Verified asset bytes, digest, MIME type and entry flag.
 * @throws {PluginAssetError} On missing, escaping, symlinked, oversized, unpinned, or tampered assets.
 */
export function verifyPluginCanvasNodeRendererAsset(
  context: PluginCanvasNodeRendererAssetContext,
  relativePath: string,
  options: VerifyPluginAssetOptions = {},
): VerifiedPluginCanvasNodeRendererAsset {
  const validatedContext = assertValidAssetContext(context);
  const relativeSegments = validateRelativeAssetSegments(
    relativePath.split("/"),
  );
  const normalizedPath = relativeSegments.join("/");
  const isEntry = normalizedPath === validatedContext.entry;
  const extension = extname(normalizedPath).toLowerCase();
  const mimeType = ASSET_MIME_TYPES[extension];
  if (mimeType === undefined) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin asset extension is not in the safe allowlist.",
    );
  }
  if (!isEntry && ENTRY_EXTENSIONS.has(extension)) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin asset may only serve the declared renderer HTML entry.",
    );
  }
  if (
    !isEntry &&
    (normalizedPath === "manifest.json" ||
      normalizedPath === "CHECKSUMS.sha256" ||
      normalizedPath === ".kvpkg-lock.json" ||
      relativeSegments.some((segment) => segment.startsWith(".")))
  ) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin package metadata is not exposed to sandboxed renderers.",
    );
  }
  if (
    isEntry &&
    !(
      relativeSegments.length === validatedContext.entrySegments.length &&
      relativeSegments.every(
        (segment, index) => segment === validatedContext.entrySegments[index],
      )
    )
  ) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin renderer entry path is invalid.",
    );
  }
  const maxAssetBytes =
    options.maxAssetBytes !== undefined &&
    Number.isSafeInteger(options.maxAssetBytes) &&
    options.maxAssetBytes > 0
      ? options.maxAssetBytes
      : MAX_PLUGIN_CANVAS_NODE_RENDERER_BYTES;
  const maxChecksumsBytes =
    options.maxChecksumsBytes !== undefined &&
    Number.isSafeInteger(options.maxChecksumsBytes) &&
    options.maxChecksumsBytes > 0
      ? options.maxChecksumsBytes
      : MAX_PLUGIN_ASSET_CHECKSUMS_BYTES;

  const checksumsBytes = readConfinedPackageFile(
    validatedContext.installRoot,
    ["CHECKSUMS.sha256"],
    maxChecksumsBytes,
  );
  if (sha256Hex(checksumsBytes) !== validatedContext.checksumsSha256) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin package CHECKSUMS.sha256 failed integrity verification.",
    );
  }
  const checksums = parseChecksumsManifest(
    new TextDecoder("utf-8", { fatal: true }).decode(checksumsBytes),
  );
  const expectedDigest = checksums.get(normalizedPath);
  if (expectedDigest === undefined) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin asset is not pinned by the package checksum manifest.",
    );
  }

  const bytes = readConfinedPackageFile(
    validatedContext.installRoot,
    relativeSegments,
    maxAssetBytes,
  );
  const digest = sha256Hex(bytes);
  if (digest !== expectedDigest) {
    throw new PluginAssetError(
      "UNSAFE_CONTENT",
      "Plugin asset failed package SHA-256 integrity verification.",
    );
  }
  if (isEntry) {
    if (digest !== validatedContext.sha256) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin Canvas node renderer asset failed SHA-256 integrity verification.",
      );
    }
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin Canvas renderer entry is not valid UTF-8 HTML.",
      );
    }
  }
  return {
    relativePath: normalizedPath,
    relativeSegments,
    bytes,
    sha256: digest,
    mimeType,
    isEntry,
  };
}

function computeInlineElementCspHashes(
  html: string,
  tagName: "script" | "style",
): readonly string[] {
  const hashes = new Set<string>();
  const pattern =
    tagName === "script"
      ? /<script(?![^>]*\s+src\s*=)[^>]*>([\s\S]*?)<\/script>/gi
      : /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let match: RegExpExecArray | null = pattern.exec(html);
  while (match !== null) {
    const body = match[1] ?? "";
    if (body.length > 0) {
      const normalized = body.replace(/\r\n?/g, "\n");
      const digest = createHash("sha256")
        .update(normalized, "utf8")
        .digest("base64");
      hashes.add(`'sha256-${digest}'`);
    }
    match = pattern.exec(html);
  }
  return [...hashes];
}

/**
 * Builds the strict CSP applied to a verified sandboxed plugin renderer HTML
 * document. Allows only the scoped plugin asset scheme (plus SHA-256 hashes of
 * inline script/style blocks from the verified entry) without `unsafe-inline`,
 * `unsafe-eval`, remote origins, network connections, forms, or framing children.
 *
 * @param pluginId Active plugin identifier.
 * @param nodeType Canvas node type owning the renderer.
 * @param typeVersion Canvas node type version.
 * @param html Verified renderer entry HTML used to hash inline script/style blocks.
 * @returns Strict `Content-Security-Policy` header value.
 */
export function buildPluginCanvasNodeRendererCsp(
  pluginId: string,
  nodeType: string,
  typeVersion: number,
  html: string,
): string {
  const scope = buildPluginCanvasNodeRendererAssetBaseUrl(
    pluginId,
    nodeType,
    typeVersion,
  );
  const scriptHashes = computeInlineElementCspHashes(html, "script");
  const styleHashes = computeInlineElementCspHashes(html, "style");
  const scriptSrc = [scope, ...scriptHashes].join(" ");
  const styleSrc = [scope, ...styleHashes].join(" ");
  return [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    `img-src ${scope} kveria-media: data: blob:`,
    `font-src ${scope} data:`,
    `media-src ${scope} kveria-media:`,
    "connect-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "child-src 'none'",
  ].join("; ");
}

function createErrorResponse(
  status: number,
  message: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      ...extraHeaders,
    },
  });
}

function mapPluginAssetErrorToStatus(error: PluginAssetError): number {
  switch (error.code) {
    case "INVALID_URL":
      return 400;
    case "NOT_FOUND":
      return 404;
    case "LIMIT_EXCEEDED":
      return 413;
    case "UNSAFE_CONTENT":
      return 403;
  }
}

/**
 * Creates a dependency-injected `kveria-plugin-asset://` handler that serves
 * only active, package-confined, checksum-verified sandboxed Canvas renderer
 * assets. The entry HTML receives a dedicated strict CSP scoped to its plugin
 * node path; non-entry assets are served with `nosniff`, no-store, and a
 * sandboxed CSP without remote origins.
 *
 * @param options Renderer-active resolver callback and optional byte ceilings.
 * @returns `PluginAssetProtocolHandler` usable with Electron `protocol.handle`.
 */
export function createPluginAssetProtocolHandler(
  options: PluginAssetProtocolHandlerOptions,
): PluginAssetProtocolHandler {
  const verifyOptions: VerifyPluginAssetOptions = {
    ...(options.maxAssetBytes !== undefined
      ? { maxAssetBytes: options.maxAssetBytes }
      : {}),
    ...(options.maxChecksumsBytes !== undefined
      ? { maxChecksumsBytes: options.maxChecksumsBytes }
      : {}),
  };

  const handleRequest = async (
    request: Request | string,
  ): Promise<Response> => {
    const rawUrl = typeof request === "string" ? request : request.url;
    const method =
      typeof request === "string" ? "GET" : request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return createErrorResponse(405, "Method Not Allowed", {
        Allow: "GET, HEAD",
      });
    }
    const parsedUrl = parsePluginCanvasNodeRendererAssetUrl(rawUrl);
    if (!parsedUrl.ok) {
      return createErrorResponse(400, parsedUrl.reason);
    }
    const requested = parsedUrl.value;
    try {
      const context = await options.resolveRenderer({
        pluginId: requested.pluginId,
        nodeType: requested.nodeType,
        typeVersion: requested.typeVersion,
      });
      if (
        context === null ||
        context.pluginId !== requested.pluginId ||
        context.nodeType !== requested.nodeType ||
        context.typeVersion !== requested.typeVersion
      ) {
        throw new PluginAssetError(
          "NOT_FOUND",
          "Active sandboxed Canvas node renderer was not found.",
        );
      }
      const asset = verifyPluginCanvasNodeRendererAsset(
        context,
        requested.relativePath,
        verifyOptions,
      );
      const commonHeaders: Record<string, string> = {
        "Content-Type": asset.mimeType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "Access-Control-Allow-Origin": "*",
      };
      if (asset.isEntry) {
        let html: string;
        try {
          html = new TextDecoder("utf-8", { fatal: true }).decode(asset.bytes);
        } catch {
          throw new PluginAssetError(
            "UNSAFE_CONTENT",
            "Plugin Canvas renderer entry is not valid UTF-8 HTML.",
          );
        }
        const responseCsp = buildPluginCanvasNodeRendererCsp(
          context.pluginId,
          context.nodeType,
          context.typeVersion,
          html,
        );
        return new Response(method === "HEAD" ? null : html, {
          status: 200,
          headers: {
            ...commonHeaders,
            "Content-Security-Policy": responseCsp,
          },
        });
      }
      const extension = extname(asset.relativePath).toLowerCase();
      let payload: Uint8Array = asset.bytes;
      if (extension === ".svg") {
        try {
          payload = sanitizeSvgBytes(asset.bytes);
        } catch {
          throw new PluginAssetError(
            "UNSAFE_CONTENT",
            "Plugin SVG asset failed sanitization.",
          );
        }
      }
      return new Response(method === "HEAD" ? null : new Uint8Array(payload), {
        status: 200,
        headers: {
          ...commonHeaders,
          "Content-Length": String(payload.byteLength),
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    } catch (error: unknown) {
      if (error instanceof PluginAssetError) {
        return createErrorResponse(
          mapPluginAssetErrorToStatus(error),
          error.message,
        );
      }
      return createErrorResponse(500, "Plugin asset verification failed.");
    }
  };

  return {
    scheme: KVERIA_PLUGIN_ASSET_SCHEME,
    handleRequest,
  };
}

/**
 * Registers the `kveria-plugin-asset://` custom protocol handler on an Electron
 * `protocol`-compatible interface and returns an idempotent cleanup callback.
 *
 * @param protocol Electron `protocol` module or deterministic test stub.
 * @param handlerOrOptions Pre-built handler or handler options.
 * @returns Cleanup callback calling `protocol.unhandle` when available.
 */
export function registerPluginAssetProtocol(
  protocol: ElectronProtocolLike,
  handlerOrOptions:
    PluginAssetProtocolHandler | PluginAssetProtocolHandlerOptions,
): () => void {
  const handler =
    "handleRequest" in handlerOrOptions
      ? handlerOrOptions
      : createPluginAssetProtocolHandler(handlerOrOptions);
  protocol.handle(KVERIA_PLUGIN_ASSET_SCHEME, (request) =>
    handler.handleRequest(request),
  );
  let unregistered = false;
  return () => {
    if (unregistered) {
      return;
    }
    unregistered = true;
    protocol.unhandle?.(KVERIA_PLUGIN_ASSET_SCHEME);
  };
}
