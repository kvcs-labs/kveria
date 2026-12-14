import type { SkillCatalog } from "../skills/catalog.ts";
import { CommandExecutionError } from "./catalog.ts";
import { getOptionalActiveSessionId } from "./helpers.ts";
import type {
  CommandDefinition,
  CoreCommandContext,
  SkillsCommandResult,
} from "./types.ts";

function requireSkillCatalog(context: CoreCommandContext): SkillCatalog {
  if (context.skillCatalog === undefined) {
    throw new CommandExecutionError(
      "No SkillCatalog is configured in this command context.",
      "VALIDATION_FAILED",
      "skillCatalog",
    );
  }
  return context.skillCatalog;
}

/**
 * Creates the schema-validated `/skills` slash command definition supporting
 * `list`, `show`, `use <name>`, and `clear` for on-demand `SKILL.md`
 * trailing-turn loading (`Option 4A`).
 *
 * @returns `CommandDefinition` for `/skills`.
 */
export function createSkillsCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  SkillsCommandResult
> {
  return {
    name: "skills",
    aliases: ["skill"],
    description:
      "Discover, inspect, activate, and clear on-demand SKILL.md instructions for trailing turns.",
    category: "extensions",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    defaultSubcommand: "list",
    usage: "/skills <list|show|use|clear> [name] [options]",
    examples: [
      "/skills list",
      "/skills list --refresh",
      "/skills show kvcs",
      "/skills use kvcs",
      "/skills clear",
    ],
    subcommands: [
      {
        name: "list",
        description:
          "List discovered SKILL.md entries across Vault, user config, and active plugins.",
        args: [
          {
            name: "activeOnly",
            type: "boolean",
            description:
              "Show only skills currently activated in this session.",
            flag: "active",
            shortFlag: "a",
            defaultValue: false,
          },
          {
            name: "refresh",
            type: "boolean",
            description: "Re-scan configured skill roots before listing.",
            flag: "refresh",
            shortFlag: "r",
            defaultValue: false,
          },
        ],
        handler(args, context) {
          const catalog = requireSkillCatalog(context);
          if (args.refresh === true) {
            catalog.refresh(context.discoverSkillsOptions);
          }
          const sessionId = getOptionalActiveSessionId(context);
          const allSummaries = catalog.list(sessionId ?? undefined);
          const skills =
            args.activeOnly === true
              ? allSummaries.filter((item) => item.active)
              : allSummaries;
          const diagnostics = catalog.getDiagnostics();

          return {
            command: "skills",
            action: "list",
            mutatesDiskFiles: false,
            sessionId,
            skills,
            activeSkills: catalog.listActive(sessionId ?? undefined),
            diagnostics,
            summary:
              skills.length === 0
                ? args.activeOnly === true
                  ? "No skills are currently active in this session."
                  : "No SKILL.md skills discovered."
                : `Found ${skills.length} skill(s): ${skills.map((s) => (s.active ? `${s.name} [active]` : s.name)).join(", ")}.`,
          };
        },
      },
      {
        name: "show",
        description:
          "Inspect metadata, triggers, bundled scripts notice, and instructions for a skill.",
        args: [
          {
            name: "name",
            type: "string",
            description: "Skill name to inspect.",
            required: true,
            positionalIndex: 0,
            flag: "name",
            shortFlag: "n",
            placeholder: "skill-name",
          },
        ],
        handler(args, context) {
          const catalog = requireSkillCatalog(context);
          const name = String(args.name);
          const skill = catalog.get(name);
          if (skill === undefined) {
            throw new CommandExecutionError(
              `Skill not found: ${name}`,
              "VALIDATION_FAILED",
              "name",
            );
          }
          const sessionId = getOptionalActiveSessionId(context);
          const scriptNotice =
            skill.bundledScripts.length > 0
              ? ` Bundled scripts (${skill.bundledScripts.join(", ")}) require explicit approval and are never executed automatically.`
              : "";

          return {
            command: "skills",
            action: "show",
            mutatesDiskFiles: false,
            sessionId,
            skill,
            activeSkills: catalog.listActive(sessionId ?? undefined),
            summary: `Skill '${skill.name}' (${skill.sourceKind}:${skill.sourceId}): ${skill.description}.${scriptNotice}`,
          };
        },
      },
      {
        name: "use",
        aliases: ["load", "activate"],
        description:
          "Activate a skill so its instructions are injected into the trailing turn without mutating Zone 1.",
        args: [
          {
            name: "name",
            type: "string",
            description: "Skill name to activate.",
            required: true,
            positionalIndex: 0,
            flag: "name",
            shortFlag: "n",
            placeholder: "skill-name",
          },
        ],
        handler(args, context) {
          const catalog = requireSkillCatalog(context);
          const sessionId = getOptionalActiveSessionId(context);
          const name = String(args.name);
          let skill;
          try {
            skill = catalog.activate(name, sessionId ?? undefined);
          } catch (error: unknown) {
            throw new CommandExecutionError(
              error instanceof Error ? error.message : String(error),
              "VALIDATION_FAILED",
              "name",
            );
          }

          const activeSkills = catalog.listActive(sessionId ?? undefined);
          const scriptNotice =
            skill.bundledScripts.length > 0
              ? ` Note: bundled scripts (${skill.bundledScripts.join(", ")}) are never executed automatically without explicit approval.`
              : "";

          return {
            command: "skills",
            action: "use",
            mutatesDiskFiles: false,
            sessionId,
            skill,
            activeSkills,
            summary: `Activated skill '${skill.name}' for trailing-turn injection (Zone 1 unchanged).${scriptNotice}`,
          };
        },
      },
      {
        name: "clear",
        description:
          "Deactivate all active skills (or a single named skill) for the current session.",
        args: [
          {
            name: "name",
            type: "string",
            description:
              "Optional skill name to deactivate (clears all active skills when omitted).",
            positionalIndex: 0,
            flag: "name",
            shortFlag: "n",
            placeholder: "skill-name",
          },
        ],
        handler(args, context) {
          const catalog = requireSkillCatalog(context);
          const sessionId = getOptionalActiveSessionId(context);
          const clearedCount =
            typeof args.name === "string"
              ? catalog.deactivate(args.name, sessionId ?? undefined)
                ? 1
                : 0
              : catalog.clearActive(sessionId ?? undefined);

          const activeSkills = catalog.listActive(sessionId ?? undefined);
          return {
            command: "skills",
            action: "clear",
            mutatesDiskFiles: false,
            sessionId,
            clearedCount,
            activeSkills,
            summary:
              clearedCount === 0
                ? "No active skills were cleared."
                : `Cleared ${clearedCount} active skill(s) from trailing-turn injection.`,
          };
        },
      },
    ],
  };
}
