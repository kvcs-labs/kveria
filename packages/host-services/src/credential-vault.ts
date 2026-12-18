import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  resolveKveriaPaths,
  type EnvMap,
  type PluginCredentialHandle,
} from "@kveria/core";
import { writeFileAtomicallyWithBackup } from "./xdg-store.ts";

/**
 * Internal symbol gating host-only decryption inside `@kveria/host-services`.
 * Intentionally omitted from public barrel exports so renderer and plugin
 * boundaries cannot invoke plaintext resolution directly.
 */
export const INTERNAL_RESOLVE_CREDENTIAL: unique symbol = Symbol(
  "kveria.credentialVault.resolveHostCredential",
);

/** Supported HTTP credential injection schemes. */
export type CredentialAuthScheme = "Bearer" | "Raw";

/** Machine-readable error codes emitted by `CredentialVault`. */
export type CredentialVaultErrorCode =
  | "SAFE_STORAGE_UNAVAILABLE"
  | "INVALID_CREDENTIAL_REF"
  | "INVALID_SECRET"
  | "INVALID_METADATA"
  | "CREDENTIAL_NOT_FOUND"
  | "PROFILE_MISMATCH"
  | "VAULT_CORRUPTED";

/**
 * Structured error thrown by `CredentialVault` without ever embedding raw
 * secret values in diagnostic messages.
 */
export class CredentialVaultError extends Error {
  /** Machine-readable failure classification code. */
  readonly code: CredentialVaultErrorCode;

  /**
   * Constructs a `CredentialVaultError` instance.
   *
   * @param code Structured vault error code.
   * @param message Secret-free diagnostic message.
   */
  constructor(code: CredentialVaultErrorCode, message: string) {
    super(message);
    this.name = "CredentialVaultError";
    this.code = code;
  }
}

/**
 * Minimal Electron `safeStorage` interface decoupling the credential vault
 * from static `electron` runtime imports.
 */
export interface SafeStorageAdapter {
  /**
   * Reports whether OS-backed encryption is currently unlocked and available.
   *
   * @returns `true` when `encryptString` and `decryptString` can operate safely.
   */
  isEncryptionAvailable(): boolean;

  /**
   * Encrypts a UTF-8 plaintext secret using the OS keychain / keyring.
   *
   * @param plainText Raw secret text to encrypt.
   * @returns Encrypted binary payload.
   */
  encryptString(plainText: string): Uint8Array;

  /**
   * Decrypts a binary payload previously encrypted by `encryptString`.
   *
   * @param encrypted Encrypted payload buffer.
   * @returns Decrypted UTF-8 plaintext secret.
   */
  decryptString(encrypted: Buffer): string;
}

/** Optional metadata stored alongside an encrypted credential reference. */
export interface CredentialStoreMetadata {
  /** Profile identifier owning this credential (defaults to `"default"`). */
  readonly profileId?: string;
  /** Optional provider or plugin identifier bound to this credential. */
  readonly providerId?: string;
  /** HTTP header name used when injecting this credential (defaults to `"Authorization"`). */
  readonly headerName?: string;
  /** Header formatting scheme (`"Bearer"` or `"Raw"`). */
  readonly scheme?: CredentialAuthScheme;
  /** Human-readable display label (must never contain the secret itself). */
  readonly label?: string;
}

/** Non-sensitive metadata descriptor returned by `CredentialVault` operations. */
export interface CredentialMetadata {
  /** Opaque credential reference identifier. */
  readonly keyRef: string;
  /** Profile identifier owning this credential. */
  readonly profileId: string;
  /** Optional bound provider or plugin identifier. */
  readonly providerId?: string;
  /** Target HTTP injection header name. */
  readonly headerName: string;
  /** HTTP header formatting scheme (`"Bearer"` or `"Raw"`). */
  readonly scheme: CredentialAuthScheme;
  /** Optional non-sensitive display label. */
  readonly label?: string;
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string;
  /** ISO-8601 last-update timestamp. */
  readonly updatedAt: string;
}

/** Optional overrides when generating a `PluginCredentialHandle`. */
export interface CredentialHandleInjectionConfig {
  /** Expected owning profile identifier (verified against stored metadata). */
  readonly profileId?: string;
  /** Optional override for the HTTP header name injected by `ScopedFetchFn`. */
  readonly headerName?: string;
}

/** Configuration options accepted by `CredentialVault` and `createCredentialVault`. */
export interface CredentialVaultOptions {
  /** Optional environment map used to resolve `$KVERIA_CONFIG_PATH` / `$XDG_CONFIG_HOME`. */
  readonly env?: EnvMap;
  /** Optional explicit vault file path overriding `$KVERIA_CONFIG_PATH/credentials.vault.json`. */
  readonly vaultFilePath?: string;
  /** Electron `safeStorage` or injected test keyring adapter. */
  readonly safeStorage?: SafeStorageAdapter;
  /** Optional deterministic clock callback for timestamps. */
  readonly nowIso?: () => string;
}

/**
 * Host-internal resolved credential payload used exclusively inside
 * `createHostScopedFetch` to construct outbound authorization headers.
 */
export interface ResolvedCredentialInjection {
  readonly keyRef: string;
  readonly profileId: string;
  readonly headerName: string;
  readonly headerValue: string;
  readonly secretValue: string;
}

interface PersistedVaultEntry {
  readonly keyRef: string;
  readonly cipherTextBase64: string;
  readonly profileId: string;
  readonly providerId?: string;
  readonly headerName: string;
  readonly scheme: CredentialAuthScheme;
  readonly label?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface PersistedVaultDocument {
  readonly schemaVersion: 1;
  readonly entries: Record<string, PersistedVaultEntry>;
}

const CREDENTIAL_KEY_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const VAULT_FILE_MODE = 0o600;
const VAULT_FILENAME = "credentials.vault.json";

function assertValidKeyRef(keyRef: unknown): string {
  if (typeof keyRef !== "string" || !CREDENTIAL_KEY_REF_RE.test(keyRef)) {
    throw new CredentialVaultError(
      "INVALID_CREDENTIAL_REF",
      "Credential keyRef must match /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.",
    );
  }
  return keyRef;
}

function assertValidProfileId(profileId: unknown): string {
  if (typeof profileId !== "string" || !PROFILE_ID_RE.test(profileId)) {
    throw new CredentialVaultError(
      "INVALID_METADATA",
      "Credential profileId must match /^[a-z0-9][a-z0-9_-]{0,63}$/.",
    );
  }
  return profileId;
}

function assertValidHeaderName(headerName: unknown): string {
  if (typeof headerName !== "string" || !HEADER_NAME_RE.test(headerName)) {
    throw new CredentialVaultError(
      "INVALID_METADATA",
      "Credential headerName must be a valid HTTP token.",
    );
  }
  return headerName;
}

function assertValidSecret(secret: unknown): string {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new CredentialVaultError(
      "INVALID_SECRET",
      "Credential secret must be a non-empty string.",
    );
  }
  if (/[\r\n\0]/.test(secret)) {
    throw new CredentialVaultError(
      "INVALID_SECRET",
      "Credential secret must not contain CR, LF, or NUL control characters.",
    );
  }
  return secret;
}

function defaultSchemeForHeader(headerName: string): CredentialAuthScheme {
  return headerName.toLowerCase() === "authorization" ? "Bearer" : "Raw";
}

function toPublicMetadata(entry: PersistedVaultEntry): CredentialMetadata {
  return {
    keyRef: entry.keyRef,
    profileId: entry.profileId,
    ...(entry.providerId !== undefined ? { providerId: entry.providerId } : {}),
    headerName: entry.headerName,
    scheme: entry.scheme,
    ...(entry.label !== undefined ? { label: entry.label } : {}),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function parsePersistedEntry(
  key: string,
  rawEntry: unknown,
): PersistedVaultEntry {
  if (!isPlainRecord(rawEntry)) {
    throw new CredentialVaultError(
      "VAULT_CORRUPTED",
      `Vault entry "${key}" must be a plain object.`,
    );
  }
  for (const prop of Object.getOwnPropertyNames(rawEntry)) {
    if (FORBIDDEN_KEYS.has(prop)) {
      throw new CredentialVaultError(
        "VAULT_CORRUPTED",
        `Vault entry "${key}" contains forbidden property "${prop}".`,
      );
    }
  }

  const keyRef = assertValidKeyRef(rawEntry.keyRef);
  if (keyRef !== key) {
    throw new CredentialVaultError(
      "VAULT_CORRUPTED",
      `Vault entry key mismatch for "${key}".`,
    );
  }
  if (
    typeof rawEntry.cipherTextBase64 !== "string" ||
    rawEntry.cipherTextBase64.length === 0
  ) {
    throw new CredentialVaultError(
      "VAULT_CORRUPTED",
      `Vault entry "${key}" is missing cipherTextBase64.`,
    );
  }

  const profileId = assertValidProfileId(rawEntry.profileId);
  const headerName = assertValidHeaderName(rawEntry.headerName);
  const scheme = rawEntry.scheme;
  if (scheme !== "Bearer" && scheme !== "Raw") {
    throw new CredentialVaultError(
      "VAULT_CORRUPTED",
      `Vault entry "${key}" has invalid auth scheme.`,
    );
  }
  if (
    typeof rawEntry.createdAt !== "string" ||
    typeof rawEntry.updatedAt !== "string"
  ) {
    throw new CredentialVaultError(
      "VAULT_CORRUPTED",
      `Vault entry "${key}" is missing timestamps.`,
    );
  }

  const providerId =
    typeof rawEntry.providerId === "string" && rawEntry.providerId.length > 0
      ? rawEntry.providerId
      : undefined;
  const label =
    typeof rawEntry.label === "string" && rawEntry.label.length > 0
      ? rawEntry.label
      : undefined;

  return {
    keyRef,
    cipherTextBase64: rawEntry.cipherTextBase64,
    profileId,
    ...(providerId !== undefined ? { providerId } : {}),
    headerName,
    scheme,
    ...(label !== undefined ? { label } : {}),
    createdAt: rawEntry.createdAt,
    updatedAt: rawEntry.updatedAt,
  };
}

/**
 * OS-keychain-backed credential vault encrypting provider/plugin secrets via
 * Electron `safeStorage` and persisting ciphertext atomically with `0o600`
 * permissions under `$KVERIA_CONFIG_PATH`.
 *
 * Plaintext secrets are never returned by public listing or handle methods and
 * may only be resolved behind the host boundary via `INTERNAL_RESOLVE_CREDENTIAL`.
 */
export class CredentialVault {
  readonly vaultFilePath: string;
  private readonly safeStorage?: SafeStorageAdapter;
  private readonly nowIso: () => string;

  /**
   * Initializes a `CredentialVault` bound to a resolved XDG config path without
   * creating files or directories on disk prior to the first write.
   *
   * @param options Vault path, `safeStorage` adapter, and clock options.
   * @throws {CredentialVaultError} If `vaultFilePath` is blank or contains NUL bytes.
   */
  constructor(options: CredentialVaultOptions = {}) {
    if (options.vaultFilePath !== undefined) {
      const cleanPath = options.vaultFilePath.trim();
      if (cleanPath.length === 0 || cleanPath.includes("\0")) {
        throw new CredentialVaultError(
          "INVALID_METADATA",
          "vaultFilePath must be non-empty without NUL bytes.",
        );
      }
      this.vaultFilePath = cleanPath;
    } else {
      const paths = resolveKveriaPaths(options.env ?? process.env);
      this.vaultFilePath = join(paths.configHome, VAULT_FILENAME);
    }
    this.safeStorage = options.safeStorage;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
  }

  /**
   * Reports whether OS keychain encryption is currently available.
   *
   * @returns `true` if a `safeStorage` adapter is configured and reports available.
   */
  isEncryptionAvailable(): boolean {
    return (
      this.safeStorage !== undefined && this.safeStorage.isEncryptionAvailable()
    );
  }

  private assertEncryptionAvailable(): SafeStorageAdapter {
    if (
      this.safeStorage === undefined ||
      !this.safeStorage.isEncryptionAvailable()
    ) {
      throw new CredentialVaultError(
        "SAFE_STORAGE_UNAVAILABLE",
        "OS safeStorage encryption is unavailable; refusing to store or decrypt credentials in plaintext.",
      );
    }
    return this.safeStorage;
  }

  private readEntriesMap(): Map<string, PersistedVaultEntry> {
    if (!existsSync(this.vaultFilePath)) {
      return new Map<string, PersistedVaultEntry>();
    }

    let parsed: unknown;
    try {
      const raw = readFileSync(this.vaultFilePath, "utf8");
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new CredentialVaultError(
        "VAULT_CORRUPTED",
        "Credential vault file could not be read or parsed as JSON.",
      );
    }

    if (!isPlainRecord(parsed) || parsed.schemaVersion !== 1) {
      throw new CredentialVaultError(
        "VAULT_CORRUPTED",
        "Credential vault file has an invalid schemaVersion.",
      );
    }
    if (!isPlainRecord(parsed.entries)) {
      throw new CredentialVaultError(
        "VAULT_CORRUPTED",
        "Credential vault file is missing an entries map.",
      );
    }

    const result = new Map<string, PersistedVaultEntry>();
    for (const key of Object.getOwnPropertyNames(parsed.entries)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new CredentialVaultError(
          "VAULT_CORRUPTED",
          `Credential vault contains forbidden key "${key}".`,
        );
      }
      const entry = parsePersistedEntry(key, parsed.entries[key]);
      result.set(key, entry);
    }
    return result;
  }

  private writeEntriesMap(entries: Map<string, PersistedVaultEntry>): void {
    const serializedEntries = Object.create(null) as Record<
      string,
      PersistedVaultEntry
    >;
    const sortedKeys = [...entries.keys()].sort();
    for (const key of sortedKeys) {
      const entry = entries.get(key);
      if (entry !== undefined) {
        serializedEntries[key] = entry;
      }
    }

    const doc: PersistedVaultDocument = {
      schemaVersion: 1,
      entries: serializedEntries,
    };

    writeFileAtomicallyWithBackup(
      this.vaultFilePath,
      `${JSON.stringify(doc, null, 2)}\n`,
    );
    chmodSync(this.vaultFilePath, VAULT_FILE_MODE);
    const backupPath = `${this.vaultFilePath}.bak`;
    if (existsSync(backupPath)) {
      chmodSync(backupPath, VAULT_FILE_MODE);
    }
  }

  /**
   * Encrypts and atomically persists a secret keyed by `credentialKeyRef`.
   * Fails closed if `safeStorage` encryption is unavailable.
   *
   * Complexity: Time `O(N)` in vault entries, Space `O(N)`.
   *
   * @param credentialKeyRef Opaque key reference identifier.
   * @param secret Plaintext secret value to encrypt (never logged or returned).
   * @param metadata Optional profile, header, scheme, and display metadata.
   * @returns Non-sensitive `CredentialMetadata` describing the stored entry.
   * @throws {CredentialVaultError} If `safeStorage` is unavailable or inputs are invalid.
   */
  storeCredential(
    credentialKeyRef: string,
    secret: string,
    metadata: CredentialStoreMetadata = {},
  ): CredentialMetadata {
    const keyRef = assertValidKeyRef(credentialKeyRef);
    const cleanSecret = assertValidSecret(secret);
    const profileId = assertValidProfileId(metadata.profileId ?? "default");
    const headerName = assertValidHeaderName(
      metadata.headerName ?? "Authorization",
    );
    const scheme = metadata.scheme ?? defaultSchemeForHeader(headerName);
    if (scheme !== "Bearer" && scheme !== "Raw") {
      throw new CredentialVaultError(
        "INVALID_METADATA",
        `Unsupported credential auth scheme: "${String(scheme)}".`,
      );
    }

    const providerId = metadata.providerId?.trim();
    if (
      metadata.providerId !== undefined &&
      (!providerId || providerId.includes("\0"))
    ) {
      throw new CredentialVaultError(
        "INVALID_METADATA",
        "providerId must be non-empty without NUL bytes when provided.",
      );
    }

    const label = metadata.label?.trim();
    if (metadata.label !== undefined && (!label || label.includes("\0"))) {
      throw new CredentialVaultError(
        "INVALID_METADATA",
        "label must be non-empty without NUL bytes when provided.",
      );
    }

    const storage = this.assertEncryptionAvailable();
    const encryptedBytes = storage.encryptString(cleanSecret);
    const cipherTextBase64 = Buffer.from(encryptedBytes).toString("base64");
    if (cipherTextBase64.length === 0) {
      throw new CredentialVaultError(
        "SAFE_STORAGE_UNAVAILABLE",
        "safeStorage.encryptString returned empty ciphertext.",
      );
    }

    const entries = this.readEntriesMap();
    const existing = entries.get(keyRef);
    const timestamp = this.nowIso();

    const nextEntry: PersistedVaultEntry = {
      keyRef,
      cipherTextBase64,
      profileId,
      ...(providerId !== undefined ? { providerId } : {}),
      headerName,
      scheme,
      ...(label !== undefined ? { label } : {}),
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    entries.set(keyRef, nextEntry);
    this.writeEntriesMap(entries);

    return toPublicMetadata(nextEntry);
  }

  /**
   * Checks whether a credential entry exists for `credentialKeyRef` without
   * decrypting any secret or creating files on disk.
   *
   * @param credentialKeyRef Opaque credential reference identifier.
   * @returns `true` if present in the vault.
   * @throws {CredentialVaultError} If `credentialKeyRef` is invalid or vault JSON is corrupted.
   */
  hasCredential(credentialKeyRef: string): boolean {
    const keyRef = assertValidKeyRef(credentialKeyRef);
    const entries = this.readEntriesMap();
    return entries.has(keyRef);
  }

  /**
   * Lists non-sensitive credential references and metadata (zero secrets and
   * zero ciphertext). Optionally filters by `profileId`.
   *
   * Complexity: Time `O(N log N)` in stored credentials, Space `O(N)`.
   *
   * @param profileId Optional profile identifier filter.
   * @returns Readonly list of `CredentialMetadata` entries.
   * @throws {CredentialVaultError} If `profileId` is malformed or vault JSON is corrupted.
   */
  listCredentialRefs(profileId?: string): readonly CredentialMetadata[] {
    const filterProfile =
      profileId !== undefined ? assertValidProfileId(profileId) : undefined;
    const entries = this.readEntriesMap();
    const items: CredentialMetadata[] = [];
    for (const key of [...entries.keys()].sort()) {
      const entry = entries.get(key);
      if (entry === undefined) {
        continue;
      }
      if (filterProfile !== undefined && entry.profileId !== filterProfile) {
        continue;
      }
      items.push(toPublicMetadata(entry));
    }
    return items;
  }

  /**
   * Removes a credential entry from the vault and rewrites the file atomically
   * with `0o600` permissions if present.
   *
   * @param credentialKeyRef Opaque credential reference identifier.
   * @returns `true` if an entry was removed, `false` if not found.
   * @throws {CredentialVaultError} If `credentialKeyRef` is invalid or vault JSON is corrupted.
   */
  deleteCredential(credentialKeyRef: string): boolean {
    const keyRef = assertValidKeyRef(credentialKeyRef);
    const entries = this.readEntriesMap();
    if (!entries.delete(keyRef)) {
      return false;
    }
    this.writeEntriesMap(entries);
    return true;
  }

  /**
   * Issues an opaque `PluginCredentialHandle` bound to `credentialKeyRef` for
   * use with `@kveria/core`'s `RemoteRuntime` and `HostScopedFetchFn`.
   *
   * @param credentialKeyRef Opaque credential reference identifier.
   * @param injectionConfig Optional profile verification and header override.
   * @returns Opaque `PluginCredentialHandle` containing zero secret material.
   * @throws {CredentialVaultError} If credential is missing or profile mismatches.
   */
  createCredentialHandle(
    credentialKeyRef: string,
    injectionConfig: CredentialHandleInjectionConfig = {},
  ): PluginCredentialHandle {
    const keyRef = assertValidKeyRef(credentialKeyRef);
    const entries = this.readEntriesMap();
    const entry = entries.get(keyRef);
    if (entry === undefined) {
      throw new CredentialVaultError(
        "CREDENTIAL_NOT_FOUND",
        `Credential reference "${keyRef}" does not exist in vault.`,
      );
    }

    const expectedProfile =
      injectionConfig.profileId !== undefined
        ? assertValidProfileId(injectionConfig.profileId)
        : entry.profileId;
    if (expectedProfile !== entry.profileId) {
      throw new CredentialVaultError(
        "PROFILE_MISMATCH",
        `Credential reference "${keyRef}" is not scoped to profile "${expectedProfile}".`,
      );
    }

    const headerName =
      injectionConfig.headerName !== undefined
        ? assertValidHeaderName(injectionConfig.headerName)
        : entry.headerName;

    return {
      keyRef,
      profileId: entry.profileId,
      headerName,
    };
  }

  /**
   * Host-only credential decryption invoked strictly by `ScopedFetchFn` after
   * pre-secret URL, `airGapped`, and `networkAllow` verification succeeds.
   *
   * @param handle Opaque `PluginCredentialHandle`.
   * @returns Header name, formatted header value, and secret for redaction.
   * @throws {CredentialVaultError} If safeStorage is unavailable, handle mismatches, or decryption fails.
   */
  [INTERNAL_RESOLVE_CREDENTIAL](
    handle: PluginCredentialHandle,
  ): ResolvedCredentialInjection {
    const keyRef = assertValidKeyRef(handle.keyRef);
    const profileId = assertValidProfileId(handle.profileId);
    const storage = this.assertEncryptionAvailable();

    const entries = this.readEntriesMap();
    const entry = entries.get(keyRef);
    if (entry === undefined) {
      throw new CredentialVaultError(
        "CREDENTIAL_NOT_FOUND",
        `Credential reference "${keyRef}" does not exist in vault.`,
      );
    }
    if (entry.profileId !== profileId) {
      throw new CredentialVaultError(
        "PROFILE_MISMATCH",
        `Credential reference "${keyRef}" does not belong to profile "${profileId}".`,
      );
    }

    const headerName =
      handle.headerName !== undefined
        ? assertValidHeaderName(handle.headerName)
        : entry.headerName;

    const cipherBuffer = Buffer.from(entry.cipherTextBase64, "base64");
    let secretValue: string;
    try {
      secretValue = storage.decryptString(cipherBuffer);
    } catch {
      throw new CredentialVaultError(
        "SAFE_STORAGE_UNAVAILABLE",
        `Failed to decrypt credential reference "${keyRef}" via safeStorage.`,
      );
    }

    const cleanSecret = assertValidSecret(secretValue);
    const scheme =
      handle.headerName !== undefined &&
      handle.headerName.toLowerCase() !== entry.headerName.toLowerCase()
        ? defaultSchemeForHeader(headerName)
        : entry.scheme;

    const headerValue =
      scheme === "Bearer" ? `Bearer ${cleanSecret}` : cleanSecret;

    return {
      keyRef,
      profileId,
      headerName,
      headerValue,
      secretValue: cleanSecret,
    };
  }
}

/**
 * Factory helper constructing a `CredentialVault` instance.
 *
 * @param options Vault path, `safeStorage` adapter, and clock options.
 * @returns Configured `CredentialVault` instance.
 */
export function createCredentialVault(
  options: CredentialVaultOptions = {},
): CredentialVault {
  return new CredentialVault(options);
}

/**
 * Creates an explicit **non-production / test-only** `SafeStorageAdapter`
 * backed by an ephemeral in-memory AES-256-GCM key. Fails closed in
 * production or packaged Electron runtimes and is never used implicitly by
 * `CredentialVault`; callers must opt in explicitly in tests.
 *
 * @returns Ephemeral AES-256-GCM `SafeStorageAdapter` for unit/integration tests.
 * @throws {CredentialVaultError} With `SAFE_STORAGE_UNAVAILABLE` when invoked in production or packaged Electron runtimes.
 */
export function createTestKeyringAdapter(): SafeStorageAdapter {
  const proc = process as {
    readonly resourcesPath?: unknown;
    readonly defaultApp?: unknown;
  };
  const isPackagedElectron =
    typeof proc.resourcesPath === "string" && proc.defaultApp !== true;
  if (process.env.NODE_ENV === "production" || isPackagedElectron) {
    throw new CredentialVaultError(
      "SAFE_STORAGE_UNAVAILABLE",
      "createTestKeyringAdapter is strictly restricted to non-production test environments.",
    );
  }
  const key = randomBytes(32);
  return {
    isEncryptionAvailable(): boolean {
      return true;
    },
    encryptString(plainText: string): Uint8Array {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([
        cipher.update(plainText, "utf8"),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, encrypted]);
    },
    decryptString(encrypted: Buffer): string {
      if (encrypted.length < 28) {
        throw new Error("Invalid test keyring ciphertext payload.");
      }
      const iv = encrypted.subarray(0, 12);
      const tag = encrypted.subarray(12, 28);
      const data = encrypted.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([
        decipher.update(data),
        decipher.final(),
      ]);
      return decrypted.toString("utf8");
    },
  };
}
