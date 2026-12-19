import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { resolveSupportedLocale, type LocaleId } from "@kveria/core";
import {
  KvpkgError,
  previewKvpkg,
  SIDECAR_KVPKG_MAX_BYTES,
  verifyKvpkg,
  type KvpkgCompressionKind,
  type KvpkgIconPreview,
  type KvpkgManifestData,
} from "@kveria/plugin-host";
import {
  validatePluginManifest,
  type CapabilityName,
} from "@kveria/plugin-sdk";
import { sanitizeSvgBytes } from "./media-protocol.ts";

/** File extension associated with Kveria offline plugin packages. */
export const KVPKG_FILE_EXTENSION = ".kvpkg" as const;

/** Origin event that triggered opening a `.kvpkg` file via OS association. */
export type KvpkgAssociationSource =
  "startup-argv" | "open-file" | "second-instance";

/** Risk tier assigned to a plain-language capability summary. */
export type CapabilityRiskLevel = "low" | "medium" | "high";

/** Plain-language explanation of a single plugin capability for end-user review. */
export interface CapabilityPlainDescription {
  readonly capability: CapabilityName;
  readonly label: string;
  readonly description: string;
  readonly riskLevel: CapabilityRiskLevel;
}

/** Localized label/description tuple stored in `CAPABILITY_LABELS`. */
export interface CapabilityLocaleEntry {
  readonly label: string;
  readonly description: string;
}

/** Minimal Electron `open-file` event surface. */
export interface ElectronOpenFileEventLike {
  preventDefault?(): void;
}

/** Minimal Electron `app` event surface needed for `.kvpkg` OS file association. */
export interface ElectronAssociationAppLike {
  on(
    event: "open-file",
    listener: (event: ElectronOpenFileEventLike, filePath: string) => void,
  ): void;
  on(
    event: "second-instance",
    listener: (
      event: unknown,
      commandLine: readonly string[],
      workingDirectory: string,
    ) => void,
  ): void;
  off?(event: string, listener: (...args: never[]) => void): void;
  removeListener?(event: string, listener: (...args: never[]) => void): void;
}

/** Options accepted by `extractKvpkgPathsFromArgv`. */
export interface ExtractKvpkgPathsOptions {
  readonly cwd?: string;
  readonly valueFlags?: ReadonlySet<string>;
}

/** Validated `.kvpkg` filesystem path metadata. */
export interface ValidatedKvpkgFilePath {
  readonly resolvedPath: string;
  readonly canonicalPath: string;
  readonly byteSize: number;
}

/** Callbacks invoked when `.kvpkg` files arrive via OS file association hooks. */
export interface KvpkgAssociationCallbacks {
  readonly onKvpkgOpen: (
    filePath: string,
    source: KvpkgAssociationSource,
  ) => void | Promise<void>;
  readonly onInvalidKvpkg?: (
    rawPath: string,
    error: Error,
    source: KvpkgAssociationSource,
  ) => void;
}

/** Options accepted by `attachKvpkgAssociationHandlers`. */
export interface AttachKvpkgAssociationOptions {
  readonly argv?: readonly string[];
  readonly cwd?: string;
}

/** Handle returned by `attachKvpkgAssociationHandlers`. */
export interface KvpkgAssociationHandle {
  readonly initialPaths: readonly string[];
  readonly detach: () => void;
}

/** Options accepted by `previewKvpkgAssociation`. */
export interface PreviewKvpkgAssociationOptions {
  readonly cwd?: string;
  readonly verifyIntegrity?: boolean;
}

/** Verified metadata and plain-language capability summary for a `.kvpkg` file. */
export interface KvpkgAssociationPreview {
  readonly filePath: string;
  readonly canonicalPath: string;
  readonly byteSize: number;
  readonly locale: LocaleId;
  readonly manifest: KvpkgManifestData;
  readonly bundleSha256: string;
  readonly manifestSha256: string;
  readonly compression: KvpkgCompressionKind;
  readonly checksumEntryCount: number;
  readonly capabilities: readonly CapabilityPlainDescription[];
  readonly capabilitySummary: string;
  readonly hasHighRiskCapabilities: boolean;
  readonly icon?: KvpkgIconPreview;
}

/**
 * Explicit i18n dictionary translating `@kveria/plugin-sdk` capabilities into
 * zero-jargon descriptions for `"en"` and `"zh-CN"`.
 */
export const CAPABILITY_LABELS: Readonly<
  Record<LocaleId, Readonly<Record<CapabilityName, CapabilityLocaleEntry>>>
> = {
  en: {
    "vault:read": {
      label: "Read Vault files",
      description: "Can read documents and notes inside your open Vaults.",
    },
    "vault:write": {
      label: "Edit Vault files",
      description:
        "Can create, update, or organize files inside your open Vaults.",
    },
    "llm:complete": {
      label: "Generate AI text",
      description:
        "Can ask your configured AI model to summarize, answer, or draft text.",
    },
    "llm:embed": {
      label: "Create search indexes",
      description:
        "Can convert text into semantic search embeddings using your configured model.",
    },
    "network:outbound": {
      label: "Connect to the internet",
      description:
        "Can send or fetch data from approved external websites or services.",
    },
    "pty:spawn": {
      label: "Open an interactive terminal",
      description:
        "Can start an interactive command-line session inside the app workbench.",
    },
    "ui:panel": {
      label: "Add a workspace panel",
      description:
        "Can display its own custom panel or view inside the app window.",
    },
    "ui:theme": {
      label: "Add safe color themes",
      description:
        "Can contribute token-only desktop appearance themes to the workbench.",
    },
    "process:spawn": {
      label: "Run a background program",
      description: "Can launch a local helper program bundled with the plugin.",
    },
  },
  "zh-CN": {
    "vault:read": {
      label: "\u8bfb\u53d6 Vault \u6587\u4ef6",
      description:
        "\u53ef\u4ee5\u8bfb\u53d6\u60a8\u5f53\u524d\u6253\u5f00\u7684 Vault \u4e2d\u7684\u6587\u6863\u548c\u7b14\u8bb0\u3002",
    },
    "vault:write": {
      label: "\u4fee\u6539 Vault \u6587\u4ef6",
      description:
        "\u53ef\u4ee5\u5728\u60a8\u5f53\u524d\u6253\u5f00\u7684 Vault \u4e2d\u521b\u5efa\u3001\u66f4\u65b0\u6216\u6574\u7406\u6587\u4ef6\u3002",
    },
    "llm:complete": {
      label: "\u751f\u6210 AI \u6587\u672c",
      description:
        "\u53ef\u4ee5\u8bf7\u6c42\u60a8\u5df2\u914d\u7f6e\u7684 AI \u6a21\u578b\u8fdb\u884c\u603b\u7ed3\u3001\u95ee\u7b54\u6216\u6587\u672c\u8d77\u8349\u3002",
    },
    "llm:embed": {
      label: "\u751f\u6210\u641c\u7d22\u7d22\u5f15",
      description:
        "\u53ef\u4ee5\u4f7f\u7528\u60a8\u5df2\u914d\u7f6e\u7684\u6a21\u578b\u5c06\u6587\u672c\u8f6c\u6362\u4e3a\u8bed\u4e49\u641c\u7d22\u5411\u91cf\u3002",
    },
    "network:outbound": {
      label: "\u8fde\u63a5\u4e92\u8054\u7f51",
      description:
        "\u53ef\u4ee5\u5411\u53d7\u4fe1\u4efb\u7684\u5916\u90e8\u7f51\u7ad9\u6216\u670d\u52a1\u53d1\u9001\u6216\u83b7\u53d6\u6570\u636e\u3002",
    },
    "pty:spawn": {
      label: "\u6253\u5f00\u4ea4\u4e92\u5f0f\u7ec8\u7aef",
      description:
        "\u53ef\u4ee5\u5728\u5e94\u7528\u5de5\u4f5c\u53f0\u5185\u542f\u52a8\u4ea4\u4e92\u5f0f\u547d\u4ee4\u884c\u4f1a\u8bdd\u3002",
    },
    "ui:panel": {
      label: "\u6dfb\u52a0\u5de5\u4f5c\u533a\u9762\u677f",
      description:
        "\u53ef\u4ee5\u5728\u5e94\u7528\u7a97\u53e3\u4e2d\u5c55\u793a\u63d2\u4ef6\u81ea\u5df1\u7684\u81ea\u5b9a\u4e49\u9762\u677f\u6216\u89c6\u56fe\u3002",
    },
    "ui:theme": {
      label: "\u6dfb\u52a0\u5b89\u5168\u914d\u8272\u4e3b\u9898",
      description:
        "\u53ef\u4ee5\u5411\u5de5\u4f5c\u53f0\u63d0\u4f9b\u4ec5\u5305\u542b\u8bbe\u8ba1\u4ee4\u724c\u7684\u684c\u9762\u5916\u89c2\u4e3b\u9898\u3002",
    },
    "process:spawn": {
      label: "\u8fd0\u884c\u540e\u53f0\u7a0b\u5e8f",
      description:
        "\u53ef\u4ee5\u542f\u52a8\u63d2\u4ef6\u9644\u5e26\u7684\u672c\u5730\u8f85\u52a9\u7a0b\u5e8f\u3002",
    },
  },
};

const CAPABILITY_RISK_LEVELS: Readonly<
  Record<CapabilityName, CapabilityRiskLevel>
> = {
  "vault:read": "low",
  "vault:write": "medium",
  "llm:complete": "medium",
  "llm:embed": "low",
  "network:outbound": "high",
  "pty:spawn": "high",
  "ui:panel": "low",
  "ui:theme": "low",
  "process:spawn": "high",
};

const SUMMARY_PREFIX: Readonly<
  Record<
    LocaleId,
    {
      readonly none: string;
      readonly listPrefix: string;
      readonly separator: string;
    }
  >
> = {
  en: {
    none: "This plugin does not request any special permissions.",
    listPrefix: "This plugin can: ",
    separator: "; ",
  },
  "zh-CN": {
    none: "\u6b64\u63d2\u4ef6\u4e0d\u9700\u8981\u4efb\u4f55\u7279\u6b8a\u6743\u9650\u3002",
    listPrefix:
      "\u6b64\u63d2\u4ef6\u5c06\u83b7\u5f97\u4ee5\u4e0b\u6743\u9650\uff1a",
    separator: "\uff1b",
  },
};

function stripOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function hasParentTraversalSegment(filePath: string): boolean {
  return filePath.split(/[\\/]+/).includes("..");
}

/**
 * Extracts and resolves `.kvpkg` file paths from an OS launch or
 * `second-instance` argument vector while respecting `--` positional
 * boundaries, ignoring option flags, stripping surrounding quotes, and
 * rejecting parent-directory (`..`) traversal segments.
 *
 * Complexity: Time `O(A)` in argument count, Space `O(A)`.
 *
 * @param argv Command-line argument vector (such as `process.argv` or Electron `commandLine`).
 * @param options Optional working directory used to resolve relative paths.
 * @returns Deduplicated list of resolved `.kvpkg` filesystem paths in argument order.
 */
export function extractKvpkgPathsFromArgv(
  argv: readonly string[],
  options: ExtractKvpkgPathsOptions = {},
): readonly string[] {
  const cwd = options.cwd ?? process.cwd();
  const valueFlags = options.valueFlags;
  const seen = new Set<string>();
  const results: string[] = [];
  let afterDoubleDash = false;
  let expectFlagValue = false;

  for (const rawArg of argv) {
    if (typeof rawArg !== "string") {
      continue;
    }
    const trimmed = rawArg.trim();
    if (trimmed.length === 0) {
      continue;
    }

    if (expectFlagValue) {
      expectFlagValue = false;
      continue;
    }

    if (!afterDoubleDash) {
      if (trimmed === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (trimmed.startsWith("-")) {
        if (!trimmed.includes("=") && valueFlags?.has(trimmed)) {
          expectFlagValue = true;
        }
        continue;
      }
    }

    const unquoted = stripOuterQuotes(trimmed);
    if (
      unquoted.length === 0 ||
      unquoted.includes("\0") ||
      hasParentTraversalSegment(unquoted) ||
      !unquoted.toLowerCase().endsWith(KVPKG_FILE_EXTENSION)
    ) {
      continue;
    }

    const resolvedPath = resolve(cwd, unquoted);
    if (!resolvedPath.toLowerCase().endsWith(KVPKG_FILE_EXTENSION)) {
      continue;
    }
    if (!seen.has(resolvedPath)) {
      seen.add(resolvedPath);
      results.push(resolvedPath);
    }
  }

  return results;
}

/**
 * Validates that a candidate OS file-association path exists on disk, is a
 * regular non-symlink `.kvpkg` file even after `realpathSync` resolution, and
 * stays within `SIDECAR_KVPKG_MAX_BYTES`.
 *
 * @param filePath Raw candidate `.kvpkg` path.
 * @param cwd Optional working directory for resolving relative paths.
 * @returns Resolved path, canonical `realpathSync` path, and file byte size.
 * @throws {KvpkgError} With `"SOURCE_INVALID"` or `"DECOMPRESSION_BOMB"` if validation fails.
 */
export function validateKvpkgAssociationPath(
  filePath: string,
  cwd: string = process.cwd(),
): ValidatedKvpkgFilePath {
  const cleanPath = stripOuterQuotes(filePath);
  if (
    cleanPath.length === 0 ||
    cleanPath.includes("\0") ||
    hasParentTraversalSegment(cleanPath) ||
    !cleanPath.toLowerCase().endsWith(KVPKG_FILE_EXTENSION)
  ) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Invalid .kvpkg file association path: "${filePath}".`,
    );
  }

  const resolvedPath = resolve(cwd, cleanPath);
  if (!existsSync(resolvedPath)) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Associated .kvpkg file does not exist: ${resolvedPath}`,
    );
  }

  const stat = lstatSync(resolvedPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Associated .kvpkg path must be a regular non-symlink file: ${resolvedPath}`,
    );
  }

  const canonicalPath = realpathSync(resolvedPath);
  if (!canonicalPath.toLowerCase().endsWith(KVPKG_FILE_EXTENSION)) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Canonical target does not preserve .kvpkg extension: ${canonicalPath}`,
    );
  }

  if (stat.size <= 0) {
    throw new KvpkgError(
      "INVALID_MAGIC",
      `Associated .kvpkg file is empty: ${resolvedPath}`,
    );
  }
  if (stat.size > SIDECAR_KVPKG_MAX_BYTES) {
    throw new KvpkgError(
      "DECOMPRESSION_BOMB",
      `Associated .kvpkg file (${stat.size} bytes) exceeds ${SIDECAR_KVPKG_MAX_BYTES} byte limit.`,
    );
  }

  return {
    resolvedPath,
    canonicalPath,
    byteSize: stat.size,
  };
}

/**
 * Registers cross-platform `.kvpkg` OS file association handlers onto an
 * Electron `app`-compatible adapter:
 * - macOS `app.on("open-file", ...)`
 * - Windows/Linux `app.on("second-instance", ...)`
 * - Initial startup `argv` scanning
 *
 * @param appAdapter Electron `app` instance or unit-test stub.
 * @param callbacks Handlers invoked for validated `.kvpkg` opens or validation failures.
 * @param options Optional startup `argv` and `cwd` overrides.
 * @returns Initial validated paths from startup `argv` and a `detach` cleanup callback.
 */
export function attachKvpkgAssociationHandlers(
  appAdapter: ElectronAssociationAppLike,
  callbacks: KvpkgAssociationCallbacks,
  options: AttachKvpkgAssociationOptions = {},
): KvpkgAssociationHandle {
  const defaultCwd = options.cwd ?? process.cwd();

  const dispatchCandidate = (
    rawPath: string,
    cwd: string,
    source: KvpkgAssociationSource,
  ): string | null => {
    try {
      const validated = validateKvpkgAssociationPath(rawPath, cwd);
      void callbacks.onKvpkgOpen(validated.resolvedPath, source);
      return validated.resolvedPath;
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      callbacks.onInvalidKvpkg?.(rawPath, err, source);
      return null;
    }
  };

  const openFileListener = (
    event: ElectronOpenFileEventLike,
    filePath: string,
  ): void => {
    event?.preventDefault?.();
    dispatchCandidate(filePath, defaultCwd, "open-file");
  };

  const secondInstanceListener = (
    _event: unknown,
    commandLine: readonly string[],
    workingDirectory: string,
  ): void => {
    const cwd =
      typeof workingDirectory === "string" && workingDirectory.length > 0
        ? workingDirectory
        : defaultCwd;
    const candidates = extractKvpkgPathsFromArgv(commandLine, { cwd });
    for (const candidate of candidates) {
      dispatchCandidate(candidate, cwd, "second-instance");
    }
  };

  appAdapter.on("open-file", openFileListener);
  appAdapter.on("second-instance", secondInstanceListener);

  const initialPaths: string[] = [];
  const startupArgv = options.argv ?? process.argv;
  for (const candidate of extractKvpkgPathsFromArgv(startupArgv, {
    cwd: defaultCwd,
  })) {
    const dispatched = dispatchCandidate(candidate, defaultCwd, "startup-argv");
    if (dispatched !== null) {
      initialPaths.push(dispatched);
    }
  }

  let detached = false;
  const detach = (): void => {
    if (detached) {
      return;
    }
    detached = true;
    const remove =
      typeof appAdapter.off === "function"
        ? appAdapter.off.bind(appAdapter)
        : typeof appAdapter.removeListener === "function"
          ? appAdapter.removeListener.bind(appAdapter)
          : undefined;
    if (remove !== undefined) {
      remove("open-file", openFileListener);
      remove("second-instance", secondInstanceListener);
    }
  };

  return {
    initialPaths,
    detach,
  };
}

/**
 * Translates `@kveria/plugin-sdk` `CapabilityName` identifiers into localized,
 * plain-language descriptions without technical jargon.
 *
 * @param capabilities Declared manifest capability identifiers.
 * @param locale Target locale (`"en"` or `"zh-CN"`, normalized via `resolveSupportedLocale`).
 * @returns Ordered list of localized plain-language capability descriptions and risk levels.
 */
export function describeCapabilitiesPlainLanguage(
  capabilities: readonly CapabilityName[],
  locale: string = "en",
): readonly CapabilityPlainDescription[] {
  const resolvedLocale = resolveSupportedLocale(locale);
  const dictionary = CAPABILITY_LABELS[resolvedLocale] ?? CAPABILITY_LABELS.en;
  const seen = new Set<CapabilityName>();
  const descriptions: CapabilityPlainDescription[] = [];

  for (const cap of capabilities) {
    if (seen.has(cap)) {
      continue;
    }
    const entry = dictionary[cap];
    if (entry === undefined) {
      continue;
    }
    seen.add(cap);
    descriptions.push({
      capability: cap,
      label: entry.label,
      description: entry.description,
      riskLevel: CAPABILITY_RISK_LEVELS[cap],
    });
  }

  return descriptions;
}

/**
 * Validates a `.kvpkg` bundle opened via OS file association, inspects its
 * header via `@kveria/core`'s `previewKvpkg` (or full `verifyKvpkg` when
 * `verifyIntegrity` is set) within `SIDECAR_KVPKG_MAX_BYTES`, sanitizes any
 * `icon.svg` preview icon, and returns plain-language capability descriptions.
 *
 * @param filePath Filesystem path to the `.kvpkg` plugin archive.
 * @param locale Target UI locale (`"en"` or `"zh-CN"`).
 * @param options Optional working directory and full-integrity verification toggle.
 * @returns Verified bundle digests, manifest, sanitized icon, and plain-language capabilities.
 * @throws {KvpkgError} If path validation, size bounds, archive parsing, or manifest checks fail.
 */
export async function previewKvpkgAssociation(
  filePath: string,
  locale: string = "en",
  options: PreviewKvpkgAssociationOptions = {},
): Promise<KvpkgAssociationPreview> {
  const validated = validateKvpkgAssociationPath(filePath, options.cwd);
  const resolvedLocale = resolveSupportedLocale(locale);
  const bundleBytes = new Uint8Array(readFileSync(validated.resolvedPath));

  const preview = await previewKvpkg(bundleBytes, {
    validateManifest: validatePluginManifest,
  });

  if (options.verifyIntegrity === true) {
    await verifyKvpkg(bundleBytes, {
      expectedBundleSha256: preview.bundleSha256,
      limits: { maxUncompressedBytes: SIDECAR_KVPKG_MAX_BYTES },
      validateManifest: validatePluginManifest,
    });
  }

  let sanitizedIcon: KvpkgIconPreview | undefined = preview.icon;
  if (preview.icon !== undefined && preview.icon.path === "icon.svg") {
    sanitizedIcon = {
      path: "icon.svg",
      data: sanitizeSvgBytes(preview.icon.data),
    };
  }

  const capabilities = describeCapabilitiesPlainLanguage(
    preview.manifest.capabilities,
    resolvedLocale,
  );
  const summaryCfg = SUMMARY_PREFIX[resolvedLocale] ?? SUMMARY_PREFIX.en;
  const capabilitySummary =
    capabilities.length === 0
      ? summaryCfg.none
      : `${summaryCfg.listPrefix}${capabilities.map((item) => item.label).join(summaryCfg.separator)}`;

  return {
    filePath: validated.resolvedPath,
    canonicalPath: validated.canonicalPath,
    byteSize: validated.byteSize,
    locale: resolvedLocale,
    manifest: preview.manifest,
    bundleSha256: preview.bundleSha256,
    manifestSha256: preview.manifestSha256,
    compression: preview.compression,
    checksumEntryCount: preview.checksumEntryCount,
    capabilities,
    capabilitySummary,
    hasHighRiskCapabilities: capabilities.some(
      (item) => item.riskLevel === "high",
    ),
    ...(sanitizedIcon !== undefined ? { icon: sanitizedIcon } : {}),
  };
}
