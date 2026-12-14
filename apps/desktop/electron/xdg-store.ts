import { randomUUID } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  createDefaultProfile,
  createQuickstartVaultManifest,
  DEFAULT_KEYBINDINGS,
  isZeroConfigFirstLaunch,
  normalizeProfileConfig,
  resolveKveriaPaths,
  resolveProfilePaths,
  SUPPORTED_LOCALES,
  validateVaultManifest,
  type EnvMap,
  type KeybindingEntry,
  type KveriaPaths,
  type LocaleId,
  type ProfileAvatarConfig,
  type ProfileConfig,
  type SourceRef,
  type ThemeMode,
  type VaultManifest,
} from "@kveria/core";

/** Input accepted by `XdgPersistenceStore.completeOnboarding`. */
export interface CompleteOnboardingDiskInput {
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly createQuickstart: boolean;
  readonly vaultName?: string;
  readonly vaultRootUri?: string;
  readonly createdAt?: string;
  readonly avatar?: ProfileAvatarConfig;
}

/** Result returned by `XdgPersistenceStore.completeOnboarding`. */
export interface CompleteOnboardingDiskResult {
  readonly paths: KveriaPaths;
  readonly profile: ProfileConfig;
  readonly profileFile: string;
  readonly keybindingsFile: string;
  readonly permissionsFile: string;
  readonly quickstartVault: VaultManifest | null;
  readonly quickstartVaultFile: string | null;
}

/** Result returned when opening a Vault manifest from disk. */
export interface OpenedVaultManifestResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
}

/** Result returned when relocating a `SourceRef.rootUri` in a Vault manifest. */
export interface RelocateVaultSourceResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly backupPath: string;
}

/** Default keybindings document persisted under `profiles/<id>/keybindings.json`. */
export interface ProfileKeybindingsDocument {
  readonly schemaVersion: 1;
  readonly overrides: Readonly<Record<string, string>>;
  readonly bindings: readonly KeybindingEntry[];
}

/** Default capability permissions document persisted under `profiles/<id>/permissions.json`. */
export interface ProfilePermissionsDocument {
  readonly schemaVersion: 1;
  readonly globalPluginsEnabled: boolean;
  readonly defaultGrantMode: "allow" | "prompt" | "deny";
  readonly plugins: Readonly<Record<string, unknown>>;
}

/** XDG-backed persistence store for Kveria desktop profiles and Vault manifests. */
export interface XdgPersistenceStore {
  /**
   * Resolves XDG configuration, data, state, and cache paths without mutating
   * the filesystem.
   *
   * @returns Immutable `KveriaPaths` descriptor.
   */
  resolvePaths(): KveriaPaths;

  /**
   * Checks whether Kveria is in a zero-config first-launch state without
   * creating `$KVERIA_CONFIG_PATH`.
   *
   * @returns `true` if the default profile file does not exist yet.
   */
  isFirstLaunch(): boolean;

  /**
   * Persists the default user profile, keybindings, permissions, and optional
   * quickstart Vault manifest atomically after onboarding completes.
   *
   * @param input User onboarding selections.
   * @returns Persisted paths, profile, and optional quickstart Vault manifest.
   * @throws {Error} If locale, theme, or quickstart Vault options are invalid.
   */
  completeOnboarding(
    input: CompleteOnboardingDiskInput,
  ): CompleteOnboardingDiskResult;

  /**
   * Reads a persisted profile configuration from disk, or `null` if absent.
   *
   * @param profileId Target profile identifier (defaults to `"default"`).
   * @returns Parsed `ProfileConfig` or `null`.
   * @throws {Error} If `profileId` is invalid or the file contains malformed data.
   */
  readProfile(profileId?: string): ProfileConfig | null;

  /**
   * Atomically writes a validated `ProfileConfig` to disk with `.bak` backup.
   *
   * @param profile Profile configuration to persist.
   * @returns Path to the written `profile.json` file.
   * @throws {Error} If `profile` fails validation.
   */
  saveProfile(profile: ProfileConfig): string;

  /**
   * Reads a persisted keybindings document from disk, or `null` if absent.
   *
   * @param profileId Target profile identifier (defaults to `"default"`).
   * @returns Parsed `ProfileKeybindingsDocument` or `null`.
   */
  readKeybindings(profileId?: string): ProfileKeybindingsDocument | null;

  /**
   * Atomically writes a `ProfileKeybindingsDocument` to disk with `.bak` backup.
   *
   * @param profileId Target profile identifier.
   * @param document Keybindings document to persist.
   * @returns Path to the written `keybindings.json` file.
   */
  saveKeybindings(
    profileId: string,
    document: ProfileKeybindingsDocument,
  ): string;

  /**
   * Resolves either a Vault identifier (`<vaultId>.vault.jsonc` inside
   * `$KVERIA_VAULT_PATH`) or an explicit manifest file path.
   *
   * @param vaultIdOrPath Vault identifier or filesystem path.
   * @returns Resolved filesystem path to the `.vault.jsonc` manifest.
   * @throws {Error} If `vaultIdOrPath` is empty or contains NUL bytes.
   */
  resolveVaultManifestPath(vaultIdOrPath: string): string;

  /**
   * Reads, parses (as JSONC), and validates a Vault manifest from disk.
   *
   * @param vaultIdOrPath Vault identifier or explicit `.vault.jsonc` path.
   * @returns Validated `VaultManifest` and its resolved disk path.
   * @throws {Error} If the manifest is missing, malformed, or invalid.
   */
  openVaultManifest(vaultIdOrPath: string): OpenedVaultManifestResult;

  /**
   * Validates and atomically persists a `VaultManifest` to disk with `.bak`.
   *
   * @param manifest Validated `VaultManifest` object.
   * @param targetPath Optional explicit target file path (defaults to `$KVERIA_VAULT_PATH/<id>.vault.jsonc`).
   * @returns Path to the written Vault manifest file.
   * @throws {Error} If `manifest` fails `validateVaultManifest`.
   */
  saveVaultManifest(manifest: VaultManifest, targetPath?: string): string;

  /**
   * Atomically updates a matching `SourceRef.rootUri` in a Vault manifest while
   * preserving the previous manifest state in `<manifest>.bak`.
   *
   * @param vaultIdOrPath Vault identifier or explicit `.vault.jsonc` path.
   * @param sourceRefId Identifier of the `SourceRef` to relocate.
   * @param nextRootUri New non-empty root URI or path.
   * @returns Updated manifest, manifest path, and `.bak` backup path.
   * @throws {Error} If the manifest or `sourceRefId` does not exist or `nextRootUri` is blank.
   */
  relocateVaultSource(
    vaultIdOrPath: string,
    sourceRefId: string,
    nextRootUri: string,
  ): RelocateVaultSourceResult;
}

const VALID_THEMES: ReadonlySet<ThemeMode> = new Set([
  "system",
  "light",
  "dark",
]);
const VAULT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function assertSupportedLocale(locale: unknown): asserts locale is LocaleId {
  if (
    typeof locale !== "string" ||
    !(SUPPORTED_LOCALES as readonly string[]).includes(locale)
  ) {
    throw new Error(`Unsupported locale: ${String(locale)}`);
  }
}

function assertSupportedTheme(theme: unknown): asserts theme is ThemeMode {
  if (typeof theme !== "string" || !VALID_THEMES.has(theme as ThemeMode)) {
    throw new Error(`Unsupported theme: ${String(theme)}`);
  }
}

function writeAllBytes(fd: number, data: Buffer): void {
  let offset = 0;
  while (offset < data.length) {
    const written = writeSync(fd, data, offset, data.length - offset);
    if (written <= 0) {
      throw new Error("Short write while flushing temporary file.");
    }
    offset += written;
  }
}

/**
 * Atomically writes `content` to `targetPath` via a sibling temporary file and
 * `fsyncSync` without creating a `.bak` sibling file (ideal for user Markdown
 * note folders so directories stay clutter-free).
 *
 * Complexity: Time `O(N)` in content byte length, Space `O(N)`.
 *
 * @param targetPath Destination filesystem path.
 * @param content UTF-8 text payload to persist.
 * @throws {Error} If `targetPath` is blank or any filesystem operation fails.
 */
export function writeFileAtomicallyClean(
  targetPath: string,
  content: string,
): void {
  const cleanTarget = targetPath.trim();
  if (cleanTarget.length === 0 || cleanTarget.includes("\0")) {
    throw new Error("Target file path must be non-empty without NUL bytes.");
  }

  mkdirSync(dirname(cleanTarget), { recursive: true });

  const suffix = randomUUID();
  const tempPath = `${cleanTarget}.tmp-${suffix}`;
  const payload = Buffer.from(content, "utf8");

  try {
    const fd = openSync(tempPath, "wx", 0o644);
    try {
      writeAllBytes(fd, payload);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tempPath, cleanTarget);
  } catch (error: unknown) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

/**
 * Atomically writes `content` to `targetPath` via a sibling temporary file and
 * `fsyncSync`, creating `<targetPath>.bak` whenever `targetPath` already exists.
 * Ensures the parent directory exists only when writing and guarantees zero
 * leftover `.tmp-*` files on failure.
 *
 * Complexity: Time `O(N)` in content byte length, Space `O(N)`.
 *
 * @param targetPath Destination filesystem path.
 * @param content UTF-8 text payload to persist.
 * @throws {Error} If `targetPath` is blank or any filesystem operation fails.
 */
export function writeFileAtomicallyWithBackup(
  targetPath: string,
  content: string,
): void {
  const cleanTarget = targetPath.trim();
  if (cleanTarget.length === 0 || cleanTarget.includes("\0")) {
    throw new Error("Target file path must be non-empty without NUL bytes.");
  }

  mkdirSync(dirname(cleanTarget), { recursive: true });

  const suffix = randomUUID();
  const tempPath = `${cleanTarget}.tmp-${suffix}`;
  const backupTempPath = `${cleanTarget}.bak.tmp-${suffix}`;
  const backupPath = `${cleanTarget}.bak`;
  const payload = Buffer.from(content, "utf8");

  try {
    const fd = openSync(tempPath, "wx", 0o600);
    try {
      writeAllBytes(fd, payload);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }

    if (existsSync(cleanTarget)) {
      copyFileSync(cleanTarget, backupTempPath);
      const bakFd = openSync(backupTempPath, "r+");
      try {
        fsyncSync(bakFd);
      } finally {
        closeSync(bakFd);
      }
      renameSync(backupTempPath, backupPath);
    }

    renameSync(tempPath, cleanTarget);
  } catch (error: unknown) {
    rmSync(tempPath, { force: true });
    rmSync(backupTempPath, { force: true });
    throw error;
  }
}

function stripJsoncComments(raw: string): string {
  const out: string[] = [];
  let i = 0;
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < raw.length) {
    const ch = raw[i]!;
    const next = i + 1 < raw.length ? raw[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n" || ch === "\r") {
        inLineComment = false;
        out.push(ch);
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === "\n" || ch === "\r") {
          out.push(ch);
        }
        i += 1;
      }
      continue;
    }

    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

function stripTrailingCommas(withoutComments: string): string {
  const out: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < withoutComments.length; i += 1) {
    const ch = withoutComments[i]!;
    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }

    if (ch === ",") {
      let lookahead = i + 1;
      while (
        lookahead < withoutComments.length &&
        /\s/.test(withoutComments[lookahead]!)
      ) {
        lookahead += 1;
      }
      const nextToken = withoutComments[lookahead];
      if (nextToken === "}" || nextToken === "]") {
        continue;
      }
    }

    out.push(ch);
  }

  return out.join("");
}

/**
 * Safely strips `//` line comments, `/* ... *\/` block comments, and trailing
 * commas outside string literals before parsing JSONC text.
 *
 * Complexity: Time `O(N)` in raw string length, Space `O(N)`.
 *
 * @param raw Raw JSONC document text.
 * @returns Parsed JSON value.
 * @throws {SyntaxError} If the stripped text is not valid JSON.
 */
export function parseJsoncContent(raw: string): unknown {
  const stripped = stripTrailingCommas(stripJsoncComments(raw));
  return JSON.parse(stripped) as unknown;
}

function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function assertValidVaultManifestObject(
  candidate: unknown,
): asserts candidate is VaultManifest {
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    Array.isArray(candidate)
  ) {
    throw new Error("Vault manifest must be a JSON object.");
  }

  const record = candidate as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.name !== "string" ||
    typeof record.createdAt !== "string" ||
    !Array.isArray(record.sources)
  ) {
    throw new Error("Vault manifest is missing required structural fields.");
  }

  for (const src of record.sources) {
    if (typeof src !== "object" || src === null || Array.isArray(src)) {
      throw new Error("Vault manifest SourceRef entry must be an object.");
    }
    const srcRecord = src as Record<string, unknown>;
    if (
      typeof srcRecord.id !== "string" ||
      typeof srcRecord.rootUri !== "string"
    ) {
      throw new Error(
        "Vault manifest SourceRef requires string id and rootUri.",
      );
    }
  }

  const validation = validateVaultManifest(candidate as VaultManifest);
  if (!validation.valid) {
    throw new Error(`Invalid Vault manifest: ${validation.errors.join("; ")}`);
  }
}

function isSafeExplicitManifestPath(candidate: string): boolean {
  const lower = candidate.toLowerCase();
  return (
    isAbsolute(candidate) &&
    !candidate.split(/[\\/]+/).includes("..") &&
    (lower.endsWith(".vault.jsonc") || lower.endsWith(".jsonc"))
  );
}

/**
 * Creates an XDG-compliant persistence store bound to an optional environment
 * dictionary (`process.env` by default). Does not touch the filesystem on creation.
 *
 * @param env Optional environment override map for XDG and `KVERIA_*` paths.
 * @returns Stateful-on-disk, side-effect-free-on-read `XdgPersistenceStore`.
 */
export function createXdgPersistenceStore(
  env: EnvMap = process.env,
): XdgPersistenceStore {
  const resolvePaths = (): KveriaPaths => resolveKveriaPaths(env);

  const isFirstLaunch = (): boolean => isZeroConfigFirstLaunch(existsSync, env);

  const resolveVaultManifestPath = (vaultIdOrPath: string): string => {
    const trimmed = vaultIdOrPath.trim();
    if (trimmed.length === 0 || trimmed.includes("\0")) {
      throw new Error(
        "Vault identifier or path must be non-empty without NUL bytes.",
      );
    }
    if (VAULT_ID_RE.test(trimmed)) {
      const vaultsDir = resolvePaths().defaultVaultsDir;
      const nestedPath = join(vaultsDir, trimmed, `${trimmed}.vault.jsonc`);
      if (existsSync(nestedPath)) {
        return nestedPath;
      }
      return join(vaultsDir, `${trimmed}.vault.jsonc`);
    }
    if (!isSafeExplicitManifestPath(trimmed)) {
      throw new Error(
        `Vault manifest path must be a valid vaultId or an absolute .vault.jsonc/.jsonc path without '..' traversal: "${trimmed}".`,
      );
    }
    return resolve(trimmed);
  };

  const saveProfile = (profile: ProfileConfig): string => {
    assertSupportedLocale(profile.locale);
    assertSupportedTheme(profile.theme);
    const normalized = normalizeProfileConfig(profile);
    const profilePaths = resolveProfilePaths(normalized.id, env);
    writeFileAtomicallyWithBackup(
      profilePaths.profileFile,
      formatJson(normalized),
    );
    return profilePaths.profileFile;
  };

  const readProfile = (profileId = "default"): ProfileConfig | null => {
    const profilePaths = resolveProfilePaths(profileId, env);
    if (!existsSync(profilePaths.profileFile)) {
      return null;
    }
    const raw = readFileSync(profilePaths.profileFile, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error("Stored profile.json must be a JSON object.");
    }
    const candidate = parsed as ProfileConfig;
    assertSupportedLocale(candidate.locale);
    assertSupportedTheme(candidate.theme);
    return normalizeProfileConfig(candidate);
  };

  const readKeybindings = (
    profileId = "default",
  ): ProfileKeybindingsDocument | null => {
    const profilePaths = resolveProfilePaths(profileId, env);
    if (!existsSync(profilePaths.keybindingsFile)) {
      return null;
    }
    const raw = readFileSync(profilePaths.keybindingsFile, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error("Stored keybindings.json must be a JSON object.");
    }
    return parsed as ProfileKeybindingsDocument;
  };

  const saveKeybindings = (
    profileId: string,
    document: ProfileKeybindingsDocument,
  ): string => {
    const profilePaths = resolveProfilePaths(profileId, env);
    writeFileAtomicallyWithBackup(
      profilePaths.keybindingsFile,
      formatJson(document),
    );
    return profilePaths.keybindingsFile;
  };

  const saveVaultManifest = (
    manifest: VaultManifest,
    targetPath?: string,
  ): string => {
    assertValidVaultManifestObject(manifest);
    const vaultsDir = resolvePaths().defaultVaultsDir;
    const nestedPath = join(
      vaultsDir,
      manifest.id,
      `${manifest.id}.vault.jsonc`,
    );
    const defaultPath = existsSync(nestedPath)
      ? nestedPath
      : join(vaultsDir, `${manifest.id}.vault.jsonc`);
    const destination =
      targetPath !== undefined ? targetPath.trim() : defaultPath;
    if (destination.length === 0 || destination.includes("\0")) {
      throw new Error("Vault manifest target path must be non-empty.");
    }
    if (targetPath !== undefined && !isSafeExplicitManifestPath(destination)) {
      throw new Error(
        `Vault manifest target path must be an absolute .vault.jsonc/.jsonc path without '..' traversal: "${destination}".`,
      );
    }
    writeFileAtomicallyWithBackup(resolve(destination), formatJson(manifest));
    return resolve(destination);
  };

  const openVaultManifest = (
    vaultIdOrPath: string,
  ): OpenedVaultManifestResult => {
    const manifestPath = resolveVaultManifestPath(vaultIdOrPath);
    if (!existsSync(manifestPath)) {
      throw new Error(`Vault manifest not found at ${manifestPath}`);
    }
    const raw = readFileSync(manifestPath, "utf8");
    const parsed = parseJsoncContent(raw);
    assertValidVaultManifestObject(parsed);
    return {
      manifest: parsed,
      manifestPath,
    };
  };

  const completeOnboarding = (
    input: CompleteOnboardingDiskInput,
  ): CompleteOnboardingDiskResult => {
    assertSupportedLocale(input.locale);
    assertSupportedTheme(input.theme);

    const paths = resolvePaths();
    const profilePaths = resolveProfilePaths("default", env);

    let quickstartVault: VaultManifest | null = null;
    let quickstartVaultFile: string | null = null;

    if (input.createQuickstart) {
      const vaultName = (input.vaultName ?? "Quickstart Vault").trim();
      const vaultRootUri = (
        input.vaultRootUri ?? "$KVERIA_VAULT_PATH/quickstart"
      ).trim();
      quickstartVault = createQuickstartVaultManifest(
        vaultName,
        vaultRootUri,
        input.createdAt,
      );
      quickstartVaultFile = saveVaultManifest(quickstartVault);
    }

    const baseProfile = createDefaultProfile({
      locale: input.locale,
      theme: input.theme,
      createdAt: input.createdAt,
      ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
    });
    const profile: ProfileConfig =
      quickstartVault !== null
        ? { ...baseProfile, recentVaultIds: [quickstartVault.id] }
        : baseProfile;

    writeFileAtomicallyWithBackup(
      profilePaths.profileFile,
      formatJson(profile),
    );

    const keybindingsDoc: ProfileKeybindingsDocument = {
      schemaVersion: 1,
      overrides: profile.keymapOverrides,
      bindings: DEFAULT_KEYBINDINGS,
    };
    writeFileAtomicallyWithBackup(
      profilePaths.keybindingsFile,
      formatJson(keybindingsDoc),
    );

    const permissionsDoc: ProfilePermissionsDocument = {
      schemaVersion: 1,
      globalPluginsEnabled: true,
      defaultGrantMode: "prompt",
      plugins: {},
    };
    writeFileAtomicallyWithBackup(
      profilePaths.permissionsFile,
      formatJson(permissionsDoc),
    );

    return {
      paths,
      profile,
      profileFile: profilePaths.profileFile,
      keybindingsFile: profilePaths.keybindingsFile,
      permissionsFile: profilePaths.permissionsFile,
      quickstartVault,
      quickstartVaultFile,
    };
  };

  const relocateVaultSource = (
    vaultIdOrPath: string,
    sourceRefId: string,
    nextRootUri: string,
  ): RelocateVaultSourceResult => {
    const cleanSourceId = sourceRefId.trim();
    const cleanRootUri = nextRootUri.trim();
    if (cleanSourceId.length === 0) {
      throw new Error("sourceRefId must be non-empty.");
    }
    if (cleanRootUri.length === 0 || cleanRootUri.includes("\0")) {
      throw new Error("nextRootUri must be non-empty without NUL bytes.");
    }

    const { manifest, manifestPath } = openVaultManifest(vaultIdOrPath);
    let matched = false;
    const updatedSources: SourceRef[] = manifest.sources.map((src) => {
      if (src.id !== cleanSourceId) {
        return src;
      }
      matched = true;
      return {
        ...src,
        rootUri: cleanRootUri,
      };
    });

    if (!matched) {
      throw new Error(
        `SourceRef "${cleanSourceId}" not found in Vault "${manifest.id}".`,
      );
    }

    const updatedManifest: VaultManifest = {
      ...manifest,
      sources: updatedSources,
    };
    saveVaultManifest(updatedManifest, manifestPath);

    return {
      manifest: updatedManifest,
      manifestPath,
      backupPath: `${manifestPath}.bak`,
    };
  };

  return {
    resolvePaths,
    isFirstLaunch,
    completeOnboarding,
    readProfile,
    saveProfile,
    readKeybindings,
    saveKeybindings,
    resolveVaultManifestPath,
    openVaultManifest,
    saveVaultManifest,
    relocateVaultSource,
  };
}
