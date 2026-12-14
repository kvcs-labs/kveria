import { discoverSkills } from "./discovery.ts";
import type {
  DiscoverSkillsOptions,
  MatchedSkill,
  MatchSkillsOptions,
  SkillDescriptor,
  SkillDiscoveryDiagnostic,
  SkillDiscoveryResult,
  SkillSummary,
} from "./types.ts";

const DEFAULT_SESSION_SCOPE = "__default__";
const DEFAULT_MAX_MATCHED_SKILLS = 4;
const DEFAULT_MAX_MATCHED_BYTES = 16 * 1024;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isBoundaryChar(ch: string | undefined): boolean {
  if (ch === undefined) {
    return true;
  }
  const code = ch.charCodeAt(0);
  const isAlnum =
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f;
  return !isAlnum;
}

function matchesTriggerPhrase(lowerPrompt: string, trigger: string): boolean {
  const needle = trigger.trim().toLowerCase();
  if (needle.length === 0) {
    return false;
  }
  let searchFrom = 0;
  while (searchFrom <= lowerPrompt.length - needle.length) {
    const idx = lowerPrompt.indexOf(needle, searchFrom);
    if (idx === -1) {
      return false;
    }
    if (needle.length > 4) {
      return true;
    }
    const before = idx > 0 ? lowerPrompt[idx - 1] : undefined;
    const afterIdx = idx + needle.length;
    const after =
      afterIdx < lowerPrompt.length ? lowerPrompt[afterIdx] : undefined;
    if (isBoundaryChar(before) && isBoundaryChar(after)) {
      return true;
    }
    searchFrom = idx + 1;
  }
  return false;
}

/** Options accepted by `SkillCatalog` / `createSkillCatalog`. */
export interface SkillCatalogOptions {
  /** Initial discovery options applied on construction (defaults to scanning `$KVERIA_CONFIG_PATH/skills`). */
  readonly discoveryOptions?: DiscoverSkillsOptions;
  /** Pre-loaded skill descriptors (skips initial filesystem scan if supplied without `scanOnInit: true`). */
  readonly initialSkills?: readonly SkillDescriptor[];
  /** When `false` and `initialSkills` is omitted, starts empty until `refresh()` is called (default `true`). */
  readonly scanOnInit?: boolean;
}

/**
 * On-demand `SKILL.md` catalog supporting multi-root discovery, per-session
 * activation (`/skills use`, `/skills clear`), and bounded trailing-turn
 * prompt matching (`Option 4A`).
 */
export class SkillCatalog {
  private readonly skills = new Map<string, SkillDescriptor>();
  private readonly activeBySession = new Map<string, Set<string>>();
  private diagnostics: readonly SkillDiscoveryDiagnostic[] = [];
  private baseDiscoveryOptions: DiscoverSkillsOptions;

  /**
   * Constructs a `SkillCatalog`.
   *
   * @param options Discovery roots, pre-loaded descriptors, and init flags.
   */
  constructor(options: SkillCatalogOptions = {}) {
    this.baseDiscoveryOptions = options.discoveryOptions ?? {};
    if (options.initialSkills !== undefined) {
      for (const skill of options.initialSkills) {
        this.skills.set(skill.name, skill);
      }
      if (options.scanOnInit === true) {
        this.refresh(this.baseDiscoveryOptions);
      }
    } else if (options.scanOnInit !== false) {
      this.refresh(this.baseDiscoveryOptions);
    }
  }

  private resolveScopeKey(sessionId?: string): string {
    const trimmed = sessionId?.trim();
    return trimmed !== undefined && trimmed.length > 0
      ? trimmed
      : DEFAULT_SESSION_SCOPE;
  }

  /**
   * Re-scans configured skill roots (`vault`, `user`, `plugin`), replacing the
   * catalog entries and pruning any active selections whose skills vanished.
   *
   * @param overrideOptions Optional discovery options overriding construction defaults.
   * @returns Latest `SkillDiscoveryResult`.
   */
  refresh(overrideOptions?: DiscoverSkillsOptions): SkillDiscoveryResult {
    if (overrideOptions !== undefined) {
      this.baseDiscoveryOptions = {
        ...this.baseDiscoveryOptions,
        ...overrideOptions,
      };
    }
    const result = discoverSkills(this.baseDiscoveryOptions);
    this.skills.clear();
    for (const skill of result.skills) {
      this.skills.set(skill.name, skill);
    }
    this.diagnostics = result.diagnostics;

    for (const activeSet of this.activeBySession.values()) {
      for (const name of [...activeSet]) {
        if (!this.skills.has(name)) {
          activeSet.delete(name);
        }
      }
    }

    return result;
  }

  /**
   * Registers or updates a single in-memory `SkillDescriptor` (useful for tests
   * or dynamic adapters).
   *
   * @param descriptor Validated skill descriptor.
   */
  register(descriptor: SkillDescriptor): void {
    this.skills.set(descriptor.name, descriptor);
  }

  /**
   * Returns lightweight metadata summaries for all discovered skills without
   * exposing full instruction bodies.
   *
   * @param sessionId Optional session identifier to mark active skills.
   * @returns Deterministically sorted `SkillSummary` list.
   */
  list(sessionId?: string): readonly SkillSummary[] {
    const scope = this.resolveScopeKey(sessionId);
    const activeSet = this.activeBySession.get(scope);
    return [...this.skills.values()]
      .sort((a, b) => compareStrings(a.name, b.name))
      .map((skill) => ({
        name: skill.name,
        description: skill.description,
        triggers: skill.triggers,
        sourceKind: skill.sourceKind,
        sourceId: skill.sourceId,
        skillFilePath: skill.skillFilePath,
        bundledScripts: skill.bundledScripts,
        scriptsRequireApproval: true,
        active: activeSet?.has(skill.name) === true,
      }));
  }

  /**
   * Returns all full `SkillDescriptor` records sorted by name.
   *
   * @returns Readonly array of discovered `SkillDescriptor` objects.
   */
  listDescriptors(): readonly SkillDescriptor[] {
    return [...this.skills.values()].sort((a, b) =>
      compareStrings(a.name, b.name),
    );
  }

  /**
   * Looks up a single skill descriptor by name.
   *
   * @param name Skill identifier.
   * @returns `SkillDescriptor` if found, otherwise `undefined`.
   */
  get(name: string): SkillDescriptor | undefined {
    return this.skills.get(name.trim());
  }

  /**
   * Checks whether a skill exists in the catalog.
   *
   * @param name Skill identifier.
   * @returns `true` if present.
   */
  has(name: string): boolean {
    return this.skills.has(name.trim());
  }

  /**
   * Returns diagnostics recorded during the most recent `refresh()` scan.
   *
   * @returns Readonly array of `SkillDiscoveryDiagnostic`.
   */
  getDiagnostics(): readonly SkillDiscoveryDiagnostic[] {
    return this.diagnostics;
  }

  /**
   * Explicitly activates a skill for trailing-turn injection (`/skills use <name>`).
   *
   * @param name Skill identifier to activate.
   * @param sessionId Optional session scope identifier.
   * @returns Activated `SkillDescriptor`.
   * @throws {Error} If `name` does not exist in the catalog.
   */
  activate(name: string, sessionId?: string): SkillDescriptor {
    const trimmed = name.trim();
    const skill = this.skills.get(trimmed);
    if (skill === undefined) {
      throw new Error(`Unknown skill "${name}".`);
    }
    const scope = this.resolveScopeKey(sessionId);
    let set = this.activeBySession.get(scope);
    if (set === undefined) {
      set = new Set<string>();
      this.activeBySession.set(scope, set);
    }
    set.add(trimmed);
    return skill;
  }

  /**
   * Deactivates a previously activated skill for the given session scope.
   *
   * @param name Skill identifier to deactivate.
   * @param sessionId Optional session scope identifier.
   * @returns `true` if the skill was active and removed.
   */
  deactivate(name: string, sessionId?: string): boolean {
    const scope = this.resolveScopeKey(sessionId);
    const set = this.activeBySession.get(scope);
    if (set === undefined) {
      return false;
    }
    return set.delete(name.trim());
  }

  /**
   * Clears all explicitly activated skills for the given session scope (`/skills clear`).
   *
   * @param sessionId Optional session scope identifier.
   * @returns Number of active skills cleared.
   */
  clearActive(sessionId?: string): number {
    const scope = this.resolveScopeKey(sessionId);
    const set = this.activeBySession.get(scope);
    if (set === undefined) {
      return 0;
    }
    const count = set.size;
    set.clear();
    return count;
  }

  /**
   * Returns currently activated `SkillDescriptor` entries for `sessionId` sorted
   * deterministically by skill name.
   *
   * @param sessionId Optional session scope identifier.
   * @returns Readonly array of active `SkillDescriptor` records.
   */
  listActive(sessionId?: string): readonly SkillDescriptor[] {
    const scope = this.resolveScopeKey(sessionId);
    const set = this.activeBySession.get(scope);
    if (set === undefined || set.size === 0) {
      return [];
    }
    const active: SkillDescriptor[] = [];
    for (const name of set) {
      const skill = this.skills.get(name);
      if (skill !== undefined) {
        active.push(skill);
      }
    }
    active.sort((a, b) => compareStrings(a.name, b.name));
    return active;
  }

  /**
   * Resolves skills to inject into a trailing turn by combining explicitly
   * activated skills with trigger-matched skills within `maxSkills` and
   * `maxBytes` caps.
   *
   * Time Complexity: O(K * T), where K is catalog size and T is average trigger count.
   * Space Complexity: O(M), where M is matched skill count.
   *
   * @param prompt Current user prompt text.
   * @param options Session scope, trigger matching toggle, and size bounds.
   * @returns Ordered `MatchedSkill` entries (explicitly activated first).
   */
  matchForPrompt(
    prompt: string,
    options: MatchSkillsOptions = {},
  ): readonly MatchedSkill[] {
    const maxSkills = Math.max(
      1,
      Math.floor(options.maxSkills ?? DEFAULT_MAX_MATCHED_SKILLS),
    );
    const maxBytes = Math.max(
      256,
      Math.floor(options.maxBytes ?? DEFAULT_MAX_MATCHED_BYTES),
    );
    const includeTriggerMatches = options.includeTriggerMatches !== false;

    const selected: MatchedSkill[] = [];
    const seenNames = new Set<string>();
    let usedBytes = 0;

    const tryAdd = (
      skill: SkillDescriptor,
      reason: MatchedSkill["reason"],
      matchedTriggers: readonly string[],
    ): boolean => {
      if (selected.length >= maxSkills || seenNames.has(skill.name)) {
        return false;
      }
      const approxBytes = Buffer.byteLength(
        `${skill.name}\n${skill.description}\n${skill.instructions}`,
        "utf8",
      );
      if (selected.length > 0 && usedBytes + approxBytes > maxBytes) {
        return false;
      }
      seenNames.add(skill.name);
      usedBytes += approxBytes;
      selected.push({ skill, reason, matchedTriggers });
      return true;
    };

    for (const activeSkill of this.listActive(options.sessionId)) {
      tryAdd(activeSkill, "explicit", []);
    }

    if (includeTriggerMatches && prompt.trim().length > 0) {
      const lowerPrompt = prompt.toLowerCase();
      for (const skill of this.listDescriptors()) {
        if (seenNames.has(skill.name) || skill.triggers.length === 0) {
          continue;
        }
        const hits = skill.triggers.filter((trigger) =>
          matchesTriggerPhrase(lowerPrompt, trigger),
        );
        if (hits.length > 0) {
          tryAdd(skill, "trigger", hits);
        }
      }
    }

    return selected;
  }
}

/**
 * Factory creating an on-demand `SkillCatalog` for `SKILL.md` discovery and
 * trailing-turn loading.
 *
 * @param options Discovery roots, pre-loaded descriptors, and init options.
 * @returns Configured `SkillCatalog` instance.
 */
export function createSkillCatalog(
  options: SkillCatalogOptions = {},
): SkillCatalog {
  return new SkillCatalog(options);
}
