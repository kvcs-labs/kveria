import {
  closeSync,
  constants as fsConstants,
  createReadStream,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { Readable } from "node:stream";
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
  isVaultRelativeRootUri,
  normalizeVaultRelativePath,
  resolveKveriaPaths,
  sanitizeSvgBytes,
  sanitizeSvgContent,
  type EnvMap,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import { IpcProtocolError } from "@kveria/desktop-ipc";
import type { IpcMainInvokeHandler } from "../main.ts";

export { sanitizeSvgBytes, sanitizeSvgContent };

/** Custom Electron protocol scheme for strictly scoped local Vault media reads. */
export const KVERIA_MEDIA_SCHEME = "kveria-media" as const;

/** Canonical IPC channel resolving a visual region anchor onto a scoped `kveria-media://` URL. */
export const MEDIA_RESOLVE_REGION_CHANNEL =
  "kveria:media:resolveRegion" as const;

/** Default maximum media file byte size served through `kveria-media://` (256 MiB). */
export const MAX_MEDIA_FILE_BYTES = 256 * 1024 * 1024;

/** Maximum SVG input byte size accepted for whole-file sanitization (4 MiB). */
export const MAX_SVG_MEDIA_BYTES = 4 * 1024 * 1024;

/** Maximum cumulative sanitized SVG bytes retained in the bounded protocol cache (32 MiB). */
export const MAX_SVG_SANITIZE_CACHE_BYTES = 32 * 1024 * 1024;

const MAX_SVG_SANITIZE_CACHE_ENTRIES = 64;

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
  readonly resolveVaultBaseDir?: (vaultId: string) => string | null;
  readonly rootResolver?: (rootUri: string) => string;
  readonly env?: EnvMap;
  readonly maxFileBytes?: number;
  readonly maxSvgBytes?: number;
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

function createErrorResponse(
  status: number,
  message: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  const headers = new Headers({
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Access-Control-Allow-Origin": "*",
    ...extraHeaders,
  });
  return new Response(message, { status, headers });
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
  readonly size: number;
  readonly mtimeMs: number;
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
    if (options.rootResolver !== undefined) {
      resolvedRoot = options.rootResolver(source.rootUri);
    } else if (isVaultRelativeRootUri(source.rootUri)) {
      const baseDir =
        options.resolveVaultBaseDir?.(vaultId) ??
        resolve(resolveKveriaPaths(options.env).defaultVaultsDir, vaultId);
      const rel = normalizeVaultRelativePath(source.rootUri, {
        allowRootDot: true,
      });
      resolvedRoot = rel === "." ? resolve(baseDir) : resolve(baseDir, rel);
    } else {
      resolvedRoot = resolveMediaRootUri(source.rootUri, options.env);
    }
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
      size: targetStat.size,
      mtimeMs: targetStat.mtimeMs,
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
 * Reads only the requested byte range from a regular file using `openSync` and
 * `readSync`, avoiding any whole-file allocation.
 *
 * @param filePath Resolved regular file path.
 * @param start Inclusive zero-based start offset.
 * @param length Number of bytes to read.
 * @returns Bytes read from the requested range (shorter only if EOF is reached).
 */
function readFileRangeSync(
  filePath: string,
  start: number,
  length: number,
): Uint8Array {
  if (length <= 0) {
    return new Uint8Array(0);
  }
  const openFlags =
    fsConstants.O_RDONLY |
    (typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0);
  const fd = openSync(filePath, openFlags);
  try {
    const buffer = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
      const bytesRead = readSync(
        fd,
        buffer,
        offset,
        length - offset,
        start + offset,
      );
      if (bytesRead <= 0) {
        break;
      }
      offset += bytesRead;
    }
    return offset === length
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.subarray(0, offset));
  } finally {
    closeSync(fd);
  }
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
  const maxFileBytes =
    options.maxFileBytes !== undefined &&
    Number.isSafeInteger(options.maxFileBytes) &&
    options.maxFileBytes > 0
      ? options.maxFileBytes
      : MAX_MEDIA_FILE_BYTES;
  const maxSvgBytes =
    options.maxSvgBytes !== undefined &&
    Number.isSafeInteger(options.maxSvgBytes) &&
    options.maxSvgBytes > 0
      ? options.maxSvgBytes
      : MAX_SVG_MEDIA_BYTES;
  const svgCache = new Map<string, Uint8Array>();
  let svgCacheBytes = 0;

  const getSanitizedSvgBytes = (
    realTarget: string,
    size: number,
    mtimeMs: number,
  ): Uint8Array => {
    const cacheKey = `${realTarget}\0${size}\0${mtimeMs}`;
    const cached = svgCache.get(cacheKey);
    if (cached !== undefined) {
      svgCache.delete(cacheKey);
      svgCache.set(cacheKey, cached);
      return cached;
    }
    const sanitized = sanitizeSvgBytes(
      new Uint8Array(readFileSync(realTarget)),
    );
    if (sanitized.byteLength > MAX_SVG_SANITIZE_CACHE_BYTES) {
      return sanitized;
    }
    while (
      svgCache.size > 0 &&
      (svgCache.size >= MAX_SVG_SANITIZE_CACHE_ENTRIES ||
        svgCacheBytes + sanitized.byteLength > MAX_SVG_SANITIZE_CACHE_BYTES)
    ) {
      const oldestKey = svgCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      const oldest = svgCache.get(oldestKey);
      svgCache.delete(oldestKey);
      if (oldest !== undefined) {
        svgCacheBytes -= oldest.byteLength;
      }
    }
    svgCache.set(cacheKey, sanitized);
    svgCacheBytes += sanitized.byteLength;
    return sanitized;
  };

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

    const file = resolution.file;
    if (file.size > maxFileBytes) {
      return createErrorResponse(
        413,
        `Media file exceeds the ${maxFileBytes}-byte limit.`,
      );
    }
    const isSvg = file.mimeType === "image/svg+xml";
    if (isSvg && file.size > maxSvgBytes) {
      return createErrorResponse(
        413,
        `SVG media exceeds the ${maxSvgBytes}-byte sanitization limit.`,
      );
    }

    const rangeHeader =
      typeof request === "string" ? null : request.headers.get("range");

    if (isSvg) {
      const payloadBytes = getSanitizedSvgBytes(
        file.realTarget,
        file.size,
        file.mtimeMs,
      );
      const totalLength = payloadBytes.byteLength;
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
            "Content-Type": file.mimeType,
            "Content-Range": `bytes ${start}-${end}/${totalLength}`,
            "Content-Length": String(slice.byteLength),
            "Accept-Ranges": "bytes",
            "X-Content-Type-Options": "nosniff",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "private, no-store",
          },
        });
      }
      const body = method === "HEAD" ? null : new Uint8Array(payloadBytes);
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Length": String(totalLength),
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const totalLength = file.size;
    const parsedRange = parseHttpByteRange(rangeHeader, totalLength);
    if (parsedRange.kind === "unsatisfiable") {
      return createErrorResponse(416, "Range Not Satisfiable", {
        "Content-Range": `bytes */${totalLength}`,
        "Accept-Ranges": "bytes",
      });
    }
    if (parsedRange.kind === "satisfiable") {
      const { start, end } = parsedRange;
      const length = end - start + 1;
      if (method === "HEAD") {
        return new Response(null, {
          status: 206,
          headers: {
            "Content-Type": file.mimeType,
            "Content-Range": `bytes ${start}-${end}/${totalLength}`,
            "Content-Length": String(length),
            "Accept-Ranges": "bytes",
            "X-Content-Type-Options": "nosniff",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "private, no-store",
          },
        });
      }
      let rangeBytes: Uint8Array;
      try {
        rangeBytes = readFileRangeSync(file.realTarget, start, length);
      } catch {
        return createErrorResponse(404, "Media file is unavailable.");
      }
      return new Response(new Uint8Array(rangeBytes), {
        status: 206,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Range": `bytes ${start}-${end}/${totalLength}`,
          "Content-Length": String(rangeBytes.byteLength),
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "private, no-store",
        },
      });
    }
    if (method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Length": String(totalLength),
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "private, no-store",
        },
      });
    }
    if (totalLength === 0) {
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Length": "0",
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "private, no-store",
        },
      });
    }
    const stream = createReadStream(file.realTarget, {
      start: 0,
      end: totalLength - 1,
    });
    const body = Readable.toWeb(
      stream,
    ) as unknown as ReadableStream<Uint8Array>;
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(totalLength),
        "Accept-Ranges": "bytes",
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Allow-Origin": "*",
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
