import type { EnvMap } from "@kveria/core";

/** Discovery origin tier for a `SKILL.md` package. */
export type SkillSourceKind = "vault" | "user" | "plugin";

/** Parsed YAML frontmatter header from a declarative `SKILL.md` file. */
export interface SkillFrontmatter {
  /** Unique lowercase or identifier-safe skill name. */
  readonly name: string;
  /** Concise human- and model-readable description of what the skill provides. */
  readonly description: string;
  /** Optional trigger phrases or keywords activating the skill on matching prompts. */
  readonly triggers: readonly string[];
  /** Optional semantic version string declared in frontmatter. */
  readonly version?: string;
  /** Optional SPDX license identifier declared in frontmatter. */
  readonly license?: string;
  /** Optional extra scalar metadata entries parsed from frontmatter. */
  readonly metadata?: Readonly<Record<string, string>>;
}

/** Result returned by `parseSkillMarkdown`. */
export type ParseSkillMarkdownResult =
  | {
      readonly ok: true;
      readonly frontmatter: SkillFrontmatter;
      readonly instructions: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

/** Complete declarative skill descriptor discovered on disk. */
export interface SkillDescriptor {
  /** Unique skill identifier from `SKILL.md` frontmatter `name`. */
  readonly name: string;
  /** Plain-language skill summary from frontmatter `description`. */
  readonly description: string;
  /** Optional trigger phrases or keywords from frontmatter `triggers`. */
  readonly triggers: readonly string[];
  /** Discovery origin tier (`"vault"`, `"user"`, or `"plugin"`). */
  readonly sourceKind: SkillSourceKind;
  /** Owning Vault ID, `"user"`, or `.kvpkg` plugin ID. */
  readonly sourceId: string;
  /** Canonical root directory containing this skill tree. */
  readonly rootDir: string;
  /** Canonical directory containing `SKILL.md`. */
  readonly skillDir: string;
  /** Canonical path to `SKILL.md`. */
  readonly skillFilePath: string;
  /** Markdown instruction body following YAML frontmatter. */
  readonly instructions: string;
  /** Deterministic lowercase SHA-256 hex digest of raw `SKILL.md` content. */
  readonly sha256: string;
  /** Skill-relative POSIX paths of bundled script files (never executed automatically). */
  readonly bundledScripts: readonly string[];
  /** Always `true`: bundled scripts require explicit user approval before execution. */
  readonly scriptsRequireApproval: true;
  /** Optional semantic version from frontmatter. */
  readonly version?: string;
  /** Optional license expression from frontmatter. */
  readonly license?: string;
  /** Optional extra scalar metadata from frontmatter. */
  readonly metadata?: Readonly<Record<string, string>>;
}

/** Lightweight skill catalog summary without loading full instruction body into prompts. */
export interface SkillSummary {
  /** Unique skill identifier from `SKILL.md` frontmatter `name`. */
  readonly name: string;
  /** Plain-language skill summary from frontmatter `description`. */
  readonly description: string;
  /** Optional trigger phrases or keywords from frontmatter `triggers`. */
  readonly triggers: readonly string[];
  /** Discovery origin tier (`"vault"`, `"user"`, or `"plugin"`). */
  readonly sourceKind: SkillSourceKind;
  /** Owning Vault ID, `"user"`, or `.kvpkg` plugin ID. */
  readonly sourceId: string;
  /** Canonical path to `SKILL.md`. */
  readonly skillFilePath: string;
  /** Skill-relative POSIX paths of bundled script files (never executed automatically). */
  readonly bundledScripts: readonly string[];
  /** Always `true`: bundled scripts require explicit user approval before execution. */
  readonly scriptsRequireApproval: true;
  /** Whether this skill is currently activated for the active session scope. */
  readonly active: boolean;
}

/** Diagnostic codes emitted while discovering and validating `SKILL.md` files. */
export type SkillDiscoveryDiagnosticCode =
  | "SYMLINK_ESCAPE"
  | "PATH_TRAVERSAL"
  | "INVALID_FRONTMATTER"
  | "DUPLICATE_SKILL"
  | "FILE_TOO_LARGE"
  | "READ_ERROR";

/** Non-fatal discovery diagnostic recorded for skipped or shadowed skills. */
export interface SkillDiscoveryDiagnostic {
  /** Machine-readable diagnostic classification. */
  readonly code: SkillDiscoveryDiagnosticCode;
  /** Filesystem path where the condition was observed. */
  readonly path: string;
  /** Configured skill root directory being scanned. */
  readonly rootDir: string;
  /** Discovery origin tier (`"vault"`, `"user"`, or `"plugin"`). */
  readonly sourceKind: SkillSourceKind;
  /** Human-readable explanation of why the candidate was rejected or shadowed. */
  readonly message: string;
}

/** Installed `.kvpkg` plugin skill root input accepted by `discoverSkills`. */
export interface PluginSkillRootInput {
  /** Reverse-DNS `.kvpkg` plugin identifier. */
  readonly pluginId: string;
  /** Canonical installation directory for this plugin. */
  readonly installDir: string;
  /** Optional relative POSIX subdirectory containing skills (defaults to `"skills"`). */
  readonly skillsSubdir?: string;
  /** Optional explicit activation flag (when `false`, plugin skills are skipped). */
  readonly active?: boolean;
}

/** Metadata about a root directory scanned during `discoverSkills`. */
export interface SkillRootInfo {
  /** Discovery origin tier (`"vault"`, `"user"`, or `"plugin"`). */
  readonly sourceKind: SkillSourceKind;
  /** Owning Vault ID, `"user"`, or `.kvpkg` plugin ID. */
  readonly sourceId: string;
  /** Filesystem root directory scanned for `SKILL.md` entries. */
  readonly rootDir: string;
  /** Whether the root directory existed on disk during discovery. */
  readonly existed: boolean;
}

/** Options accepted by `discoverSkills` and `SkillCatalog.refresh`. */
export interface DiscoverSkillsOptions {
  /** Environment map used to resolve `$KVERIA_CONFIG_PATH/skills/` (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional explicit override for the user config skills directory. */
  readonly userSkillsDir?: string;
  /** Optional Vault root directory whose `.kveria/skills/` directory is scanned. */
  readonly vaultDir?: string;
  /** Optional explicit override for the Vault skills directory. */
  readonly vaultSkillsDir?: string;
  /** Optional Vault identifier label attached to Vault-discovered skills. */
  readonly vaultId?: string;
  /** Active `.kvpkg` plugin installation roots to scan for bundled skills. */
  readonly pluginSkillRoots?: readonly PluginSkillRootInput[];
  /** Maximum permitted `SKILL.md` file size in bytes (defaults to `262144` = 256 KiB). */
  readonly maxSkillFileBytes?: number;
  /** Optional diagnostic listener invoked for every rejected or shadowed skill entry. */
  readonly onDiagnostic?: (diagnostic: SkillDiscoveryDiagnostic) => void;
}

/** Discovery output returned by `discoverSkills`. */
export interface SkillDiscoveryResult {
  /** Deterministically ordered, deduplicated valid `SkillDescriptor` entries. */
  readonly skills: readonly SkillDescriptor[];
  /** Diagnostics for rejected symlinks/traversals, invalid frontmatter, or shadowed duplicates. */
  readonly diagnostics: readonly SkillDiscoveryDiagnostic[];
  /** Summary of roots inspected during discovery. */
  readonly scannedRoots: readonly SkillRootInfo[];
}

/** Reason a skill was selected for trailing-turn injection. */
export type SkillMatchReason = "explicit" | "trigger";

/** Skill matched for a prompt turn along with selection reason. */
export interface MatchedSkill {
  /** Full resolved `SkillDescriptor` selected for trailing-turn injection. */
  readonly skill: SkillDescriptor;
  /** Whether selection came from `/skills use` (`"explicit"`) or prompt triggers (`"trigger"`). */
  readonly reason: SkillMatchReason;
  /** Trigger phrases that matched the prompt when `reason === "trigger"`. */
  readonly matchedTriggers: readonly string[];
}

/** Options accepted by `SkillCatalog.matchForPrompt`. */
export interface MatchSkillsOptions {
  /** Session identifier scoping explicitly activated `/skills use` selections. */
  readonly sessionId?: string;
  /** Whether to also match declarative frontmatter `triggers` against prompt text (default `true`). */
  readonly includeTriggerMatches?: boolean;
  /** Maximum number of skills to inject into a single trailing turn (default `4`). */
  readonly maxSkills?: number;
  /** Maximum UTF-8 byte budget for formatted trailing-turn skills (default `16384`). */
  readonly maxBytes?: number;
}

/** Options accepted by `formatMatchedSkillsForTrailingTurn`. */
export interface FormatSkillsForTrailingTurnOptions {
  /** Maximum UTF-8 byte budget for the formatted `[Active Skills]` block (default `16384`). */
  readonly maxBytes?: number;
}
