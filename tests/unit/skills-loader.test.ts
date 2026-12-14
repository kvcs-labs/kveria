import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProviderConfig, EnvMap } from "@kveria/core";
import {
  createBuiltInAgentCommandCatalog,
  createBuiltInAgentRuntime,
  createSkillCatalog,
  discoverSkills,
  formatMatchedSkillsForTrailingTurn,
  parseSkillMarkdown,
  type CoreCommandContext,
  type SkillsCommandResult,
} from "@kveria/agent";
import { openHarnessDatabase } from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-skills-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("On-Demand SKILL.md Loader, Containment, & /skills Command (KVR-0043)", () => {
  test("parseSkillMarkdown parses YAML frontmatter in O(N) time and rejects malformed or prototype-polluting inputs", () => {
    const valid = parseSkillMarkdown(`---
name: kvcs-research
description: "Query grounded KVCS assertions"
version: 1.2.0
license: Apache-2.0
triggers:
  - "knowledge graph"
  - tms
metadata:
  owner: kveria-core
---

Always verify K-5 quote SHA-256 offsets before citing.
`);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.frontmatter.name).toBe("kvcs-research");
      expect(valid.frontmatter.description).toBe(
        "Query grounded KVCS assertions",
      );
      expect(valid.frontmatter.triggers).toEqual(["knowledge graph", "tms"]);
      expect(valid.frontmatter.version).toBe("1.2.0");
      expect(valid.frontmatter.license).toBe("Apache-2.0");
      expect(valid.frontmatter.metadata).toEqual({ owner: "kveria-core" });
      expect(valid.instructions).toBe(
        "Always verify K-5 quote SHA-256 offsets before citing.",
      );
    }

    const inlineTriggers = parseSkillMarkdown(`---
name: inline-demo
description: Inline triggers
triggers: [alpha, "beta, gamma", 'delta']
---
Body text.
`);
    expect(inlineTriggers.ok).toBe(true);
    if (inlineTriggers.ok) {
      expect(inlineTriggers.frontmatter.triggers).toEqual([
        "alpha",
        "beta, gamma",
        "delta",
      ]);
    }

    // Reject missing delimiters, missing required fields, and __proto__.
    expect(parseSkillMarkdown("no frontmatter").ok).toBe(false);
    expect(parseSkillMarkdown("---\nname: unclosed\n").ok).toBe(false);
    expect(parseSkillMarkdown("---\nname: no-desc\n---\nhi").ok).toBe(false);
    expect(
      parseSkillMarkdown(
        "---\nname: bad\ndescription: x\n__proto__: polluted\n---\nhi",
      ).ok,
    ).toBe(false);

    // Linear-time behavior on large adversarial input (no ReDoS).
    const longSpaces = " ".repeat(50_000);
    const startMs = performance.now();
    const res = parseSkillMarkdown(
      `---\nname: perf-test\ndescription: ${longSpaces}ok\n---\nBody`,
    );
    const elapsedMs = performance.now() - startMs;
    expect(res.ok).toBe(true);
    expect(elapsedMs).toBeLessThan(200);
  });

  test("discovers skills across user config, Vault .kveria/skills, and active .kvpkg plugins while rejecting symlink escapes and never executing scripts", () => {
    const root = makeTempDir();
    const configDir = join(root, "kveria-config");
    const vaultDir = join(root, "my-vault");
    const pluginActiveDir = join(root, "plugins", "org.kveria.pdf", "1.0.0");
    const pluginInactiveDir = join(root, "plugins", "org.kveria.off", "1.0.0");
    const outsideDir = join(root, "outside-secrets");
    const markerFile = join(root, "script-executed.marker");

    mkdirSync(join(configDir, "skills", "user-note"), { recursive: true });
    mkdirSync(join(configDir, "skills", "shared-skill"), { recursive: true });
    mkdirSync(join(vaultDir, ".kveria", "skills", "shared-skill", "scripts"), {
      recursive: true,
    });
    mkdirSync(join(pluginActiveDir, "skills", "pdf-extract"), {
      recursive: true,
    });
    mkdirSync(join(pluginInactiveDir, "skills", "disabled-skill"), {
      recursive: true,
    });
    mkdirSync(outsideDir, { recursive: true });

    writeFileSync(
      join(outsideDir, "SKILL.md"),
      "---\nname: escaped-secret\ndescription: Should never load\n---\nEXFIL",
      "utf8",
    );

    // Symlink escape cases inside user skills root.
    const symlinkSkillDir = join(configDir, "skills", "symlinked-dir");
    symlinkSync(outsideDir, symlinkSkillDir, "dir");

    const fileEscapeDir = join(configDir, "skills", "file-escape");
    mkdirSync(fileEscapeDir, { recursive: true });
    symlinkSync(join(outsideDir, "SKILL.md"), join(fileEscapeDir, "SKILL.md"));

    // User skill + lower-precedence shared-skill.
    writeFileSync(
      join(configDir, "skills", "user-note", "SKILL.md"),
      `---\nname: user-note\ndescription: User personal note skill\ntriggers: [outline]\n---\nUse crisp bullet points.`,
      "utf8",
    );
    writeFileSync(
      join(configDir, "skills", "shared-skill", "SKILL.md"),
      `---\nname: shared-skill\ndescription: User version\n---\nUser instructions.`,
      "utf8",
    );

    // Vault skill shadowing user shared-skill + bundled script that must NEVER run.
    writeFileSync(
      join(vaultDir, ".kveria", "skills", "shared-skill", "SKILL.md"),
      `---\nname: shared-skill\ndescription: Vault override skill\ntriggers: ["vault rule"]\n---\nVault instructions win.`,
      "utf8",
    );
    const scriptPath = join(
      vaultDir,
      ".kveria",
      "skills",
      "shared-skill",
      "scripts",
      "build.sh",
    );
    writeFileSync(scriptPath, `#!/bin/sh\ntouch "${markerFile}"\n`, "utf8");
    chmodSync(scriptPath, 0o755);

    // Active vs inactive plugin skills.
    writeFileSync(
      join(pluginActiveDir, "skills", "pdf-extract", "SKILL.md"),
      `---\nname: pdf-extract\ndescription: Extract PDF outlines\ntriggers: [pdf]\n---\nRead PDF headers cleanly.`,
      "utf8",
    );
    writeFileSync(
      join(pluginInactiveDir, "skills", "disabled-skill", "SKILL.md"),
      `---\nname: disabled-skill\ndescription: Should not load\n---\nDisabled.`,
      "utf8",
    );

    const env: EnvMap = { KVERIA_CONFIG_PATH: configDir };
    const result = discoverSkills({
      env,
      vaultDir,
      vaultId: "vault-main",
      pluginSkillRoots: [
        {
          pluginId: "org.kveria.pdf",
          installDir: pluginActiveDir,
          active: true,
        },
        {
          pluginId: "org.kveria.off",
          installDir: pluginInactiveDir,
          active: false,
        },
        {
          pluginId: "org.kveria.bad",
          installDir: pluginActiveDir,
          skillsSubdir: "../../outside-secrets",
          active: true,
        },
      ],
    });

    const names = result.skills.map((s) => s.name);
    expect(names).toEqual(["pdf-extract", "shared-skill", "user-note"]);
    expect(names).not.toContain("escaped-secret");
    expect(names).not.toContain("disabled-skill");

    // Vault precedence overrides user definition.
    const shared = result.skills.find((s) => s.name === "shared-skill")!;
    expect(shared.sourceKind).toBe("vault");
    expect(shared.instructions).toBe("Vault instructions win.");
    expect(shared.bundledScripts).toEqual(["scripts/build.sh"]);
    expect(shared.scriptsRequireApproval).toBe(true);

    // Bundled script was NEVER executed!
    expect(existsSync(markerFile)).toBe(false);

    // Diagnostics recorded symlink escapes, path traversal, and shadowing.
    expect(
      result.diagnostics.filter((d) => d.code === "SYMLINK_ESCAPE").length,
    ).toBe(2);
    expect(result.diagnostics.some((d) => d.code === "PATH_TRAVERSAL")).toBe(
      true,
    );
    expect(result.diagnostics.some((d) => d.code === "DUPLICATE_SKILL")).toBe(
      true,
    );

    // Trailing-turn formatter includes approval notice and bounds bytes.
    const formatted = formatMatchedSkillsForTrailingTurn([shared]);
    expect(formatted).toContain("[Active Skills]");
    expect(formatted).toContain("APPROVAL REQUIRED");
    expect(formatted).toContain("scripts/build.sh");
    expect(formatted).toContain("Vault instructions win.");
  });

  test("executes /skills list|show|use|clear via CommandCatalog and injects into trailing turn only without mutating Zone 1", async () => {
    const root = makeTempDir();
    const configDir = join(root, "kveria-config");
    mkdirSync(join(configDir, "skills", "citations"), { recursive: true });
    mkdirSync(join(configDir, "skills", "diagram"), { recursive: true });

    writeFileSync(
      join(configDir, "skills", "citations", "SKILL.md"),
      `---\nname: citations\ndescription: Enforce strict K-5 citation blocks\ntriggers: [cite, provenance]\n---\nAlways cite exact SHA-256 digests.`,
      "utf8",
    );
    writeFileSync(
      join(configDir, "skills", "diagram", "SKILL.md"),
      `---\nname: diagram\ndescription: Render Mermaid architecture diagrams\n---\nUse flowchart LR syntax.`,
      "utf8",
    );

    const skillCatalog = createSkillCatalog({
      discoveryOptions: { env: { KVERIA_CONFIG_PATH: configDir } },
    });

    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const catalog = createBuiltInAgentCommandCatalog();
      expect(catalog.has("skills", "chat")).toBe(true);
      expect(catalog.has("skill", "cli")).toBe(true);

      const context: CoreCommandContext = {
        harnessDatabase: db,
        vaultId: "vault-skills",
        activeSessionId: "sess-1",
        skillCatalog,
      };

      const listRes = await catalog.execute("/skills list", context, "chat");
      expect(listRes.ok).toBe(true);
      if (listRes.ok) {
        const res = listRes.result as SkillsCommandResult;
        expect(res.skills?.map((s) => s.name)).toEqual([
          "citations",
          "diagram",
        ]);
        expect(res.skills?.every((s) => !s.active)).toBe(true);
      }

      const showRes = await catalog.execute(
        "/skills show citations",
        context,
        "palette",
      );
      expect(showRes.ok).toBe(true);
      if (showRes.ok) {
        const res = showRes.result as SkillsCommandResult;
        expect(res.skill?.instructions).toBe(
          "Always cite exact SHA-256 digests.",
        );
      }

      const useRes = await catalog.execute(
        "/skills use diagram",
        context,
        "chat",
      );
      expect(useRes.ok).toBe(true);
      if (useRes.ok) {
        const res = useRes.result as SkillsCommandResult;
        expect(res.activeSkills?.map((s) => s.name)).toEqual(["diagram"]);
      }

      // Now run BuiltInAgentRuntime across turns and verify:
      // 1) Zone 1 SHA-256 stays IDENTICAL whether skills are active, trigger-matched, or cleared!
      // 2) Active + trigger-matched skills appear ONLY in trailing user message Zone 2 snapshot!
      const recordedPayloads: Array<{
        readonly messages: readonly {
          readonly role: string;
          readonly content: string | null;
        }[];
      }> = [];

      const provider: AgentProviderConfig = {
        id: "local-mock",
        kind: "local",
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen-local",
        featureFlags: {
          toolCalling: false,
          structuredJson: true,
          vision: false,
          prefixCacheHint: true,
        },
      };

      const runtime = createBuiltInAgentRuntime({
        provider,
        budgetPolicy: {
          confirmationThresholdUsd: 1,
          maxToolLoopSteps: 3,
          maxOutputTokens: 256,
          dialogueBudgetBytes: 16_384,
        },
        zone1aProtocolRules: ["You are Kveria, a grounded research assistant."],
        zone1bPolicyRules: ["Never fabricate citations."],
        agentContext: { sessionId: "sess-1" },
        skillCatalog,
        fetchFn: (_url: string, init?: RequestInit) => {
          const bodyText = typeof init?.body === "string" ? init.body : "{}";
          const parsed = JSON.parse(bodyText) as {
            messages: { role: string; content: string | null }[];
          };
          recordedPayloads.push(parsed);
          return Promise.resolve(
            new Response(
              JSON.stringify({
                choices: [{ message: { role: "assistant", content: "Done." } }],
                usage: { prompt_tokens: 100, completion_tokens: 10 },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          );
        },
      });

      // Turn 1: `diagram` explicitly active + `citations` trigger-matched by "cite".
      const turn1 = await runtime.runTurn({
        question: "Please cite the architecture and draw a graph.",
      });
      expect(turn1.activatedSkillNames).toEqual(["diagram", "citations"]);

      const msgTurn1System = recordedPayloads[0]!.messages.find(
        (m) => m.role === "system",
      );
      const msgTurn1TrailingUser = recordedPayloads[0]!.messages.at(-1)!;
      expect(msgTurn1System?.content).not.toContain("[Active Skills]");
      expect(msgTurn1System?.content).not.toContain("Mermaid");
      expect(msgTurn1System?.content).not.toContain("SHA-256 digests");
      expect(msgTurn1TrailingUser.role).toBe("user");
      expect(msgTurn1TrailingUser.content).toContain("[Zone 2 Snapshot]");
      expect(msgTurn1TrailingUser.content).toContain("[Active Skills]");
      expect(msgTurn1TrailingUser.content).toContain(
        "Use flowchart LR syntax.",
      );
      expect(msgTurn1TrailingUser.content).toContain(
        "Always cite exact SHA-256 digests.",
      );

      // Clear active skills via /skills clear.
      const clearRes = await catalog.execute("/skills clear", context, "chat");
      expect(clearRes.ok).toBe(true);
      if (clearRes.ok) {
        const res = clearRes.result as SkillsCommandResult;
        expect(res.clearedCount).toBe(1);
        expect(res.activeSkills).toEqual([]);
      }

      // Turn 2: no active or trigger-matched skills; Zone 1 SHA-256 MUST stay identical!
      const turn2 = await runtime.runTurn({
        question: "Summarize the overview.",
      });
      expect(turn2.activatedSkillNames).toBeUndefined();
      expect(turn2.zone1Sha256).toBe(turn1.zone1Sha256);
      expect(turn2.zone1aSha256).toBe(turn1.zone1aSha256);
      expect(turn2.zone1bSha256).toBe(turn1.zone1bSha256);
      expect(turn2.zone1CacheHit).toBe(true);

      const msgTurn2TrailingUser = recordedPayloads[1]!.messages.at(-1)!;
      expect(msgTurn2TrailingUser.content).not.toContain("[Active Skills]");
    } finally {
      db.close();
    }
  });

  test("enforces combined skillMaxCount uniformly across explicit request.activeSkills and skillCatalog matches", async () => {
    const root = makeTempDir();
    const configDir = join(root, "kveria-config");
    mkdirSync(join(configDir, "skills", "catalog-one"), { recursive: true });
    mkdirSync(join(configDir, "skills", "catalog-two"), { recursive: true });

    writeFileSync(
      join(configDir, "skills", "catalog-one", "SKILL.md"),
      `---\nname: catalog-one\ndescription: First catalog skill\ntriggers: [combine]\n---\nCatalog one body.`,
      "utf8",
    );
    writeFileSync(
      join(configDir, "skills", "catalog-two", "SKILL.md"),
      `---\nname: catalog-two\ndescription: Second catalog skill\ntriggers: [combine]\n---\nCatalog two body.`,
      "utf8",
    );

    const skillCatalog = createSkillCatalog({
      discoveryOptions: { env: { KVERIA_CONFIG_PATH: configDir } },
    });

    const explicitA = skillCatalog.get("catalog-one")!;
    const explicitB = {
      ...explicitA,
      name: "explicit-extra",
      description: "Extra explicit skill",
      instructions: "Explicit extra body.",
    };

    const runtime = createBuiltInAgentRuntime({
      provider: {
        id: "local-mock",
        kind: "local",
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen-local",
        featureFlags: {
          toolCalling: false,
          structuredJson: true,
          vision: false,
          prefixCacheHint: true,
        },
      },
      budgetPolicy: {
        confirmationThresholdUsd: 1,
        maxToolLoopSteps: 3,
        maxOutputTokens: 256,
        dialogueBudgetBytes: 16_384,
      },
      zone1aProtocolRules: ["System prompt"],
      skillCatalog,
      skillMaxCount: 2,
      fetchFn: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [{ message: { role: "assistant", content: "Ok." } }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
    });

    // 1 explicit + 2 catalog triggers = 3 candidates, capped to skillMaxCount: 2.
    const resCapped = await runtime.runTurn({
      question: "Please combine everything.",
      activeSkills: [explicitB],
    });
    expect(resCapped.activatedSkillNames).toEqual([
      "explicit-extra",
      "catalog-one",
    ]);

    // 2 explicit skills alone hit skillMaxCount: 2, leaving 0 slots for catalog.
    const resExplicitOnly = await runtime.runTurn({
      question: "Please combine everything.",
      activeSkills: [explicitB, explicitA],
    });
    expect(resExplicitOnly.activatedSkillNames).toEqual([
      "explicit-extra",
      "catalog-one",
    ]);
  });
});
