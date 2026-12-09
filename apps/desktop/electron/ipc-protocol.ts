import { isAbsolute } from "node:path";
import {
  SUPPORTED_LOCALES,
  type DoctorReport,
  type FtsChunkHit,
  type KveriaPaths,
  type KvcsQcceQueryResult,
  type KvpkgLockRecord,
  type LocaleId,
  type ReconcileVaultResult,
  type SqliteIntegrityReport,
  type ThemeMode,
  type VaultManifest,
} from "@kveria/core";
import type {
  CompleteOnboardingDiskInput,
  CompleteOnboardingDiskResult,
  RelocateVaultSourceResult,
} from "./xdg-store.ts";

/** Canonical IPC channel names exposed across Kveria Electron preload/main. */
export const IPC_CHANNELS = {
  pathsResolve: "kveria:paths:resolve",
  onboardingComplete: "kveria:onboarding:complete",
  vaultOpen: "kveria:vault:open",
  vaultCreateQuickstart: "kveria:vault:createQuickstart",
  vaultReconcile: "kveria:vault:reconcile",
  vaultRelocateSource: "kveria:vault:relocateSource",
  qcceQuery: "kveria:qcce:query",
  doctorRun: "kveria:doctor:run",
  pluginInstallLocal: "kveria:plugin:installLocal",
} as const;

/** Union of all valid Kveria IPC channel strings. */
export type IpcChannelName = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** Structured error codes emitted by IPC schema validation and host handlers. */
export type IpcErrorCode =
  | "INVALID_PAYLOAD"
  | "INVALID_IDENTIFIER"
  | "PROTOTYPE_POLLUTION_REJECTED"
  | "VAULT_NOT_FOUND"
  | "VAULT_SCOPE_VIOLATION"
  | "VAULT_MANIFEST_INVALID"
  | "SOURCE_NOT_FOUND"
  | "PLUGIN_BUNDLE_INVALID"
  | "PLUGIN_INSTALL_FAILED"
  | "INTERNAL_ERROR";

/** Typed error thrown when IPC payload validation or host execution fails. */
export class IpcProtocolError extends Error {
  readonly code: IpcErrorCode;
  readonly channel?: string;

  /**
   * Constructs an `IpcProtocolError` with an explicit machine-readable error code.
   *
   * @param code Structured IPC error code.
   * @param message Human-readable diagnostic description.
   * @param channel Optional originating IPC channel name.
   */
  constructor(code: IpcErrorCode, message: string, channel?: string) {
    super(message);
    this.name = "IpcProtocolError";
    this.code = code;
    this.channel = channel;
  }
}

/** Response returned by `kveria:paths:resolve`. */
export interface PathsResolveResult {
  readonly paths: KveriaPaths;
  readonly isFirstLaunch: boolean;
}

/** Request payload accepted by `kveria:vault:open`. */
export interface VaultOpenRequest {
  readonly vaultIdOrPath: string;
}

/** Response returned by `kveria:vault:open` and `kveria:vault:createQuickstart`. */
export interface VaultOpenResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
}

/** Request payload accepted by `kveria:vault:createQuickstart`. */
export interface QuickstartVaultRequest {
  readonly name?: string;
  readonly rootUri?: string;
  readonly createdAt?: string;
}

/** Request payload accepted by `kveria:vault:reconcile`. */
export interface VaultReconcileRequest {
  readonly vaultId: string;
  readonly dryRun?: boolean;
  readonly confirmMissing?: boolean;
}

/** Request payload accepted by `kveria:vault:relocateSource`. */
export interface VaultRelocateSourceRequest {
  readonly vaultIdOrPath: string;
  readonly sourceRefId: string;
  readonly nextRootUri: string;
}

/** Request payload accepted by `kveria:qcce:query`. */
export interface QcceQueryRequest {
  readonly vaultId: string;
  readonly question: string;
  readonly maxRevealOrdinal?: number | null;
  readonly maxCards?: number;
  readonly maxContextBytes?: number;
  readonly hops?: number;
  readonly scopeFilter?: string | null;
  readonly includeStructuralHubs?: boolean;
  readonly includeReviewFlagged?: boolean;
  readonly ftsLimit?: number;
}

/** Response returned by `kveria:qcce:query`. */
export interface QcceQueryResponse {
  readonly vaultId: string;
  readonly qcce: KvcsQcceQueryResult;
  readonly ftsHits: readonly FtsChunkHit[];
}

/** Request payload accepted by `kveria:doctor:run`. */
export interface DoctorRunRequest {
  readonly vaultId: string;
  readonly checkHorizons?: boolean;
  readonly checkCharCutoffs?: boolean;
  readonly sinceCommitId?: string | null;
}

/** Response returned by `kveria:doctor:run`. */
export interface DoctorRunResponse {
  readonly vaultId: string;
  readonly sqliteIntegrity: SqliteIntegrityReport;
  readonly kvcsDoctor: DoctorReport;
  readonly ok: boolean;
}

/** Request payload accepted by `kveria:plugin:installLocal`. */
export interface PluginInstallLocalRequest {
  readonly bundlePath: string;
  readonly expectedBundleSha256?: string;
  readonly overwrite?: boolean;
}

/** Response returned by `kveria:plugin:installLocal`. */
export interface PluginInstallLocalResult {
  readonly lockRecord: KvpkgLockRecord;
  readonly installDir: string;
  readonly lockFilePath: string;
}

/** Re-exported request/response types for complete 9-channel IPC contract typing. */
export type {
  CompleteOnboardingDiskInput,
  CompleteOnboardingDiskResult,
  ReconcileVaultResult,
  RelocateVaultSourceResult,
};

const VAULT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SOURCE_REF_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
const VALID_THEMES: ReadonlySet<string> = new Set(["system", "light", "dark"]);
const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function assertSafeObjectGraph(
  value: unknown,
  channel?: string,
  active: WeakSet<object> = new WeakSet<object>(),
  verified: WeakSet<object> = new WeakSet<object>(),
): void {
  if (value === null || typeof value !== "object") {
    return;
  }

  if (active.has(value)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "IPC payload contains a cyclic object reference.",
      channel,
    );
  }
  if (verified.has(value)) {
    return;
  }

  active.add(value);

  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        assertSafeObjectGraph(item, channel, active, verified);
      }
      verified.add(value);
      return;
    }

    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto !== Object.prototype && proto !== null) {
      throw new IpcProtocolError(
        "PROTOTYPE_POLLUTION_REJECTED",
        "IPC payload contains a non-plain object prototype.",
        channel,
      );
    }

    for (const key of Object.getOwnPropertyNames(value)) {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        throw new IpcProtocolError(
          "PROTOTYPE_POLLUTION_REJECTED",
          `IPC payload contains forbidden prototype-pollution key "${key}".`,
          channel,
        );
      }
      const child = (value as Record<string, unknown>)[key];
      assertSafeObjectGraph(child, channel, active, verified);
    }
    verified.add(value);
  } finally {
    active.delete(value);
  }
}

function assertPlainObject(
  payload: unknown,
  channel: string,
): Record<string, unknown> {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `IPC channel "${channel}" requires a plain object payload.`,
      channel,
    );
  }
  assertSafeObjectGraph(payload, channel);
  return payload as Record<string, unknown>;
}

function assertNoControlOrNul(
  raw: string,
  field: string,
  channel: string,
): void {
  if (raw.includes("\0")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must not contain NUL bytes.`,
      channel,
    );
  }
}

function requireNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a string.`,
      channel,
    );
  }
  assertNoControlOrNul(value, field, channel);
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a non-empty string.`,
      channel,
    );
  }
  return trimmed;
}

function optionalNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a string when provided.`,
      channel,
    );
  }
  assertNoControlOrNul(value, field, channel);
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must not be blank when provided.`,
      channel,
    );
  }
  return trimmed;
}

function optionalBoolean(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): boolean | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a boolean when provided.`,
      channel,
    );
  }
  return value;
}

function requireVaultId(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string {
  const value = requireNonEmptyString(record, field, channel);
  if (!VAULT_ID_RE.test(value)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid ${field}: "${value}".`,
      channel,
    );
  }
  return value;
}

function requireSourceRefId(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string {
  const value = requireNonEmptyString(record, field, channel);
  if (!SOURCE_REF_ID_RE.test(value)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid ${field}: "${value}".`,
      channel,
    );
  }
  return value;
}

function hasParentTraversalSegment(filePath: string): boolean {
  return filePath.split(/[\\/]+/).includes("..");
}

function validateVaultIdOrPath(raw: string, channel: string): string {
  if (VAULT_ID_RE.test(raw)) {
    return raw;
  }
  const lower = raw.toLowerCase();
  if (
    !isAbsolute(raw) ||
    hasParentTraversalSegment(raw) ||
    (!lower.endsWith(".vault.jsonc") && !lower.endsWith(".jsonc"))
  ) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vaultIdOrPath: must be a valid vaultId or an absolute .vault.jsonc/.jsonc path without traversal ("${raw}").`,
      channel,
    );
  }
  return raw;
}

function optionalBoundedInt(
  record: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
  channel: string,
): number | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an integer between ${min} and ${max}.`,
      channel,
    );
  }
  return value;
}

/**
 * Validates payload for `kveria:paths:resolve`. Accepts `undefined` or a safe
 * empty plain object and rejects non-objects or prototype-polluting keys.
 *
 * @param payload Raw IPC request payload.
 * @throws {IpcProtocolError} On non-plain-object or polluted payload.
 */
export function validatePathsResolveRequest(payload: unknown): void {
  if (payload === undefined) {
    return;
  }
  const obj = assertPlainObject(payload, IPC_CHANNELS.pathsResolve);
  if (Object.keys(obj).length > 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "kveria:paths:resolve does not accept request parameters.",
      IPC_CHANNELS.pathsResolve,
    );
  }
}

/**
 * Validates payload for `kveria:onboarding:complete`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `CompleteOnboardingDiskInput`.
 * @throws {IpcProtocolError} If locale, theme, or optional fields are invalid.
 */
export function validateOnboardingCompleteRequest(
  payload: unknown,
): CompleteOnboardingDiskInput {
  const channel = IPC_CHANNELS.onboardingComplete;
  const record = assertPlainObject(payload, channel);

  const locale = record.locale;
  if (
    typeof locale !== "string" ||
    !(SUPPORTED_LOCALES as readonly string[]).includes(locale)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported locale: ${String(locale)}.`,
      channel,
    );
  }

  const theme = record.theme;
  if (typeof theme !== "string" || !VALID_THEMES.has(theme)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported theme: ${String(theme)}.`,
      channel,
    );
  }

  if (typeof record.createQuickstart !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "createQuickstart must be a boolean.",
      channel,
    );
  }

  const vaultName = optionalNonEmptyString(record, "vaultName", channel);
  const vaultRootUri = optionalNonEmptyString(record, "vaultRootUri", channel);
  const createdAt = optionalNonEmptyString(record, "createdAt", channel);

  return {
    locale: locale as LocaleId,
    theme: theme as ThemeMode,
    createQuickstart: record.createQuickstart,
    ...(vaultName !== undefined ? { vaultName } : {}),
    ...(vaultRootUri !== undefined ? { vaultRootUri } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:open`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultOpenRequest`.
 * @throws {IpcProtocolError} If `vaultIdOrPath` is missing or malformed.
 */
export function validateVaultOpenRequest(payload: unknown): VaultOpenRequest {
  const channel = IPC_CHANNELS.vaultOpen;
  const record = assertPlainObject(payload, channel);
  const raw = requireNonEmptyString(record, "vaultIdOrPath", channel);
  return {
    vaultIdOrPath: validateVaultIdOrPath(raw, channel),
  };
}

/**
 * Validates payload for `kveria:vault:createQuickstart`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `QuickstartVaultRequest`.
 * @throws {IpcProtocolError} If optional strings are blank or polluted.
 */
export function validateQuickstartVaultRequest(
  payload: unknown,
): QuickstartVaultRequest {
  const channel = IPC_CHANNELS.vaultCreateQuickstart;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const name = optionalNonEmptyString(record, "name", channel);
  const rootUri = optionalNonEmptyString(record, "rootUri", channel);
  const createdAt = optionalNonEmptyString(record, "createdAt", channel);
  return {
    ...(name !== undefined ? { name } : {}),
    ...(rootUri !== undefined ? { rootUri } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:reconcile`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReconcileRequest`.
 * @throws {IpcProtocolError} If `vaultId` or flags are invalid.
 */
export function validateVaultReconcileRequest(
  payload: unknown,
): VaultReconcileRequest {
  const channel = IPC_CHANNELS.vaultReconcile;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const dryRun = optionalBoolean(record, "dryRun", channel);
  const confirmMissing = optionalBoolean(record, "confirmMissing", channel);
  return {
    vaultId,
    ...(dryRun !== undefined ? { dryRun } : {}),
    ...(confirmMissing !== undefined ? { confirmMissing } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:relocateSource`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultRelocateSourceRequest`.
 * @throws {IpcProtocolError} If `vaultIdOrPath`, `sourceRefId`, or `nextRootUri` is invalid.
 */
export function validateVaultRelocateSourceRequest(
  payload: unknown,
): VaultRelocateSourceRequest {
  const channel = IPC_CHANNELS.vaultRelocateSource;
  const record = assertPlainObject(payload, channel);
  const vaultIdOrPath = validateVaultIdOrPath(
    requireNonEmptyString(record, "vaultIdOrPath", channel),
    channel,
  );
  const sourceRefId = requireSourceRefId(record, "sourceRefId", channel);
  const nextRootUri = requireNonEmptyString(record, "nextRootUri", channel);

  return {
    vaultIdOrPath,
    sourceRefId,
    nextRootUri,
  };
}

/**
 * Validates payload for `kveria:qcce:query`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `QcceQueryRequest`.
 * @throws {IpcProtocolError} If `vaultId`, `question`, or bounded integer parameters are invalid.
 */
export function validateQcceQueryRequest(payload: unknown): QcceQueryRequest {
  const channel = IPC_CHANNELS.qcceQuery;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const question = requireNonEmptyString(record, "question", channel);

  let maxRevealOrdinal: number | null | undefined;
  if (record.maxRevealOrdinal !== undefined) {
    if (record.maxRevealOrdinal === null) {
      maxRevealOrdinal = null;
    } else if (
      typeof record.maxRevealOrdinal === "number" &&
      Number.isInteger(record.maxRevealOrdinal) &&
      record.maxRevealOrdinal >= 0
    ) {
      maxRevealOrdinal = record.maxRevealOrdinal;
    } else {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "maxRevealOrdinal must be a non-negative integer or null.",
        channel,
      );
    }
  }

  const maxCards = optionalBoundedInt(record, "maxCards", 1, 256, channel);
  const maxContextBytes = optionalBoundedInt(
    record,
    "maxContextBytes",
    1,
    1_048_576,
    channel,
  );
  const hops = optionalBoundedInt(record, "hops", 1, 8, channel);
  const ftsLimit = optionalBoundedInt(record, "ftsLimit", 1, 200, channel);

  let scopeFilter: string | null | undefined;
  if (record.scopeFilter !== undefined) {
    if (record.scopeFilter === null) {
      scopeFilter = null;
    } else {
      scopeFilter = requireNonEmptyString(record, "scopeFilter", channel);
    }
  }

  const includeStructuralHubs = optionalBoolean(
    record,
    "includeStructuralHubs",
    channel,
  );
  const includeReviewFlagged = optionalBoolean(
    record,
    "includeReviewFlagged",
    channel,
  );

  return {
    vaultId,
    question,
    ...(maxRevealOrdinal !== undefined ? { maxRevealOrdinal } : {}),
    ...(maxCards !== undefined ? { maxCards } : {}),
    ...(maxContextBytes !== undefined ? { maxContextBytes } : {}),
    ...(hops !== undefined ? { hops } : {}),
    ...(scopeFilter !== undefined ? { scopeFilter } : {}),
    ...(includeStructuralHubs !== undefined ? { includeStructuralHubs } : {}),
    ...(includeReviewFlagged !== undefined ? { includeReviewFlagged } : {}),
    ...(ftsLimit !== undefined ? { ftsLimit } : {}),
  };
}

/**
 * Validates payload for `kveria:doctor:run`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `DoctorRunRequest`.
 * @throws {IpcProtocolError} If `vaultId` or options are invalid.
 */
export function validateDoctorRunRequest(payload: unknown): DoctorRunRequest {
  const channel = IPC_CHANNELS.doctorRun;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const checkHorizons = optionalBoolean(record, "checkHorizons", channel);
  const checkCharCutoffs = optionalBoolean(record, "checkCharCutoffs", channel);

  let sinceCommitId: string | null | undefined;
  if (record.sinceCommitId !== undefined) {
    sinceCommitId =
      record.sinceCommitId === null
        ? null
        : requireNonEmptyString(record, "sinceCommitId", channel);
  }

  return {
    vaultId,
    ...(checkHorizons !== undefined ? { checkHorizons } : {}),
    ...(checkCharCutoffs !== undefined ? { checkCharCutoffs } : {}),
    ...(sinceCommitId !== undefined ? { sinceCommitId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:installLocal`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginInstallLocalRequest`.
 * @throws {IpcProtocolError} If `bundlePath` is not a valid `.kvpkg` path or digest is malformed.
 */
export function validatePluginInstallLocalRequest(
  payload: unknown,
): PluginInstallLocalRequest {
  const channel = IPC_CHANNELS.pluginInstallLocal;
  const record = assertPlainObject(payload, channel);
  const bundlePath = requireNonEmptyString(record, "bundlePath", channel);
  if (
    !isAbsolute(bundlePath) ||
    hasParentTraversalSegment(bundlePath) ||
    !bundlePath.toLowerCase().endsWith(".kvpkg")
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "bundlePath must be an absolute .kvpkg path without '..' traversal.",
      channel,
    );
  }

  let expectedBundleSha256: string | undefined;
  if (record.expectedBundleSha256 !== undefined) {
    const rawHash = requireNonEmptyString(
      record,
      "expectedBundleSha256",
      channel,
    );
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "expectedBundleSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    expectedBundleSha256 = rawHash.toLowerCase();
  }

  const overwrite = optionalBoolean(record, "overwrite", channel);

  return {
    bundlePath,
    ...(expectedBundleSha256 !== undefined ? { expectedBundleSha256 } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
  };
}
