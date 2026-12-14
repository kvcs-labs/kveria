import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveKveriaPaths, truncateUtf8OnCharBoundary } from "@kveria/core";
import { parseSkillMarkdown } from "./parser.ts";
import type {
  DiscoverSkillsOptions,
  FormatSkillsForTrailingTurnOptions,
  SkillDescriptor,
  SkillDiscoveryDiagnostic,
  SkillDiscoveryResult,
  SkillRootInfo,
  SkillSourceKind,
} from "./types.ts";

const DEFAULT_MAX_SKILL_FILE_BYTES = 256 * 1024;
const DEFAULT_TRAILING_SKILLS_MAX_BYTES = 16 * 1024;
const MAX_SKILL_SCAN_DEPTH = 4;

const SKIPPED_SCAN_DIRS: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  "scripts",
  "assets",
  "references",
  "dist",
  "build",
]);

const SCRIPT_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".sh",
  ".bash",
  ".zsh",
  ".fish",
  ".py",
  ".ts",
  ".js",
  ".mjs",
  ".cjs",
  ".ps1",
  ".bat",
  ".cmd",
]);

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isContainedWithinRoot(
  resolvedRoot: string,
  resolvedCandidate: string,
): boolean {
  if (resolvedCandidate === resolvedRoot) {
    return true;
  }
  const prefix = resolvedRoot.endsWith(sep) ? resolvedRoot : resolvedRoot + sep;
  return resolvedCandidate.startsWith(prefix);
}

function validateRelativeSubdir(subdir: string): string | null {
  if (
    subdir.includes("\0") ||
    subdir.includes("\\") ||
    subdir.startsWith("/") ||
    isAbsolute(subdir)
  ) {
    return null;
  }
  const trimmed = subdir.trim();
  if (trimmed.length === 0 || trimmed === ".") {
    return ".";
  }
  const stripped = trimmed.startsWith("./") ? trimmed.slice(2) : trimmed;
  const segments = stripped.split("/");
  const clean: string[] = [];
  for (const seg of segments) {
    if (seg === "..") {
      return null;
    }
    if (seg.length === 0 || seg === ".") {
      continue;
    }
    clean.push(seg);
  }
  return clean.length === 0 ? "." : clean.join("/");
}

function isScriptFileName(name: string): boolean {
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx <= 0) {
    return false;
  }
  return SCRIPT_FILE_EXTENSIONS.has(name.slice(dotIdx).toLowerCase());
}

function collectBundledScripts(
  skillDir: string,
  resolvedRoot: string,
): readonly string[] {
  const scripts: string[] = [];
  const visitedDirs = new Set<string>();

  const walkScripts = (
    dir: string,
    inScriptsFolder: boolean,
    depth: number,
  ) => {
    if (depth > 3) {
      return;
    }
    let resolvedDir: string;
    try {
      resolvedDir = realpathSync(dir);
    } catch {
      return;
    }
    if (!isContainedWithinRoot(resolvedRoot, resolvedDir)) {
      return;
    }
    if (visitedDirs.has(resolvedDir)) {
      return;
    }
    visitedDirs.add(resolvedDir);

    let entries;
    try {
      entries = readdirSync(resolvedDir, { withFileTypes: true }).sort((a, b) =>
        compareStrings(a.name, b.name),
      );
    } catch {
      return;
    }

    for (const entry of entries) {
      if (
        entry.name === "." ||
        entry.name === ".." ||
        entry.name.includes("\0") ||
        entry.name.includes("/") ||
        entry.name.includes("\\")
      ) {
        continue;
      }
      const fullPath = join(resolvedDir, entry.name);
      let resolvedEntry: string;
      try {
        lstatSync(fullPath);
        resolvedEntry = realpathSync(fullPath);
      } catch {
        continue;
      }
      if (!isContainedWithinRoot(resolvedRoot, resolvedEntry)) {
        continue;
      }
      let stat;
      try {
        stat = statSync(resolvedEntry);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (entry.name === "scripts" || inScriptsFolder) {
          walkScripts(resolvedEntry, true, depth + 1);
        }
        continue;
      }
      if (
        stat.isFile() &&
        entry.name !== "SKILL.md" &&
        (inScriptsFolder || isScriptFileName(entry.name))
      ) {
        const relPosix = relative(skillDir, resolvedEntry).replaceAll(
          "\\",
          "/",
        );
        if (relPosix.length > 0 && !relPosix.startsWith("..")) {
          scripts.push(relPosix);
        }
      }
    }
  };

  walkScripts(skillDir, false, 0);
  scripts.sort(compareStrings);
  return scripts;
}

interface ScanRootDescriptor {
  readonly sourceKind: SkillSourceKind;
  readonly sourceId: string;
  readonly rootDir: string;
  readonly containmentBaseDir?: string;
}

/**
 * Discovers declarative `SKILL.md` files across active `.kvpkg` plugin skill
 * paths, user config (`$KVERIA_CONFIG_PATH/skills/`), and Vault `.kveria/skills/`
 * while strictly enforcing `realpath` containment and rejecting symlinks or
 * path traversal escaping skill roots. Never executes bundled scripts.
 *
 * Precedence on duplicate skill names: `vault` > `user` > `plugin`.
 *
 * Time Complexity: O(F * S), where F is scanned files and S is max skill file size.
 * Space Complexity: O(K), where K is total discovered skills and diagnostics.
 *
 * @param options Optional user, Vault, and plugin skill root overrides.
 * @returns Deterministically ordered `SkillDescriptor` list, diagnostics, and scanned roots.
 */
export function discoverSkills(
  options: DiscoverSkillsOptions = {},
): SkillDiscoveryResult {
  const env = options.env ?? process.env;
  const maxSkillFileBytes = Math.max(
    1024,
    Math.floor(options.maxSkillFileBytes ?? DEFAULT_MAX_SKILL_FILE_BYTES),
  );
  const diagnostics: SkillDiscoveryDiagnostic[] = [];
  const emitDiagnostic = (diag: SkillDiscoveryDiagnostic): void => {
    diagnostics.push(diag);
    options.onDiagnostic?.(diag);
  };

  const rootsToScan: ScanRootDescriptor[] = [];

  if (options.pluginSkillRoots !== undefined) {
    for (const pluginRoot of options.pluginSkillRoots) {
      if (pluginRoot.active === false) {
        continue;
      }
      const subdir = validateRelativeSubdir(
        pluginRoot.skillsSubdir ?? "skills",
      );
      if (subdir === null) {
        emitDiagnostic({
          code: "PATH_TRAVERSAL",
          path: pluginRoot.skillsSubdir ?? "skills",
          rootDir: pluginRoot.installDir,
          sourceKind: "plugin",
          message: `Plugin "${pluginRoot.pluginId}" declared unsafe skillsSubdir "${pluginRoot.skillsSubdir}".`,
        });
        continue;
      }
      const candidateRoot =
        subdir === "."
          ? resolve(pluginRoot.installDir)
          : resolve(pluginRoot.installDir, subdir);
      rootsToScan.push({
        sourceKind: "plugin",
        sourceId: pluginRoot.pluginId,
        rootDir: candidateRoot,
        containmentBaseDir: pluginRoot.installDir,
      });
    }
  }

  const userSkillsDir =
    options.userSkillsDir?.trim() ||
    join(resolveKveriaPaths(env).configHome, "skills");
  rootsToScan.push({
    sourceKind: "user",
    sourceId: "user",
    rootDir: userSkillsDir,
  });

  if (
    options.vaultSkillsDir !== undefined &&
    options.vaultSkillsDir.trim().length > 0
  ) {
    rootsToScan.push({
      sourceKind: "vault",
      sourceId: options.vaultId ?? "vault",
      rootDir: options.vaultSkillsDir.trim(),
      ...(options.vaultDir !== undefined
        ? { containmentBaseDir: options.vaultDir }
        : {}),
    });
  } else if (
    options.vaultDir !== undefined &&
    options.vaultDir.trim().length > 0
  ) {
    rootsToScan.push({
      sourceKind: "vault",
      sourceId: options.vaultId ?? "vault",
      rootDir: join(options.vaultDir.trim(), ".kveria", "skills"),
      containmentBaseDir: options.vaultDir.trim(),
    });
  }

  const scannedRoots: SkillRootInfo[] = [];
  const skillsByName = new Map<string, SkillDescriptor>();

  for (const rootSpec of rootsToScan) {
    if (rootSpec.rootDir.includes("\0")) {
      emitDiagnostic({
        code: "PATH_TRAVERSAL",
        path: rootSpec.rootDir,
        rootDir: rootSpec.rootDir,
        sourceKind: rootSpec.sourceKind,
        message: "Skill root path contains NUL byte.",
      });
      scannedRoots.push({
        sourceKind: rootSpec.sourceKind,
        sourceId: rootSpec.sourceId,
        rootDir: rootSpec.rootDir,
        existed: false,
      });
      continue;
    }

    if (!existsSync(rootSpec.rootDir)) {
      scannedRoots.push({
        sourceKind: rootSpec.sourceKind,
        sourceId: rootSpec.sourceId,
        rootDir: rootSpec.rootDir,
        existed: false,
      });
      continue;
    }

    let resolvedRoot: string;
    try {
      const rootLstat = lstatSync(rootSpec.rootDir);
      resolvedRoot = realpathSync(rootSpec.rootDir);
      if (!statSync(resolvedRoot).isDirectory()) {
        scannedRoots.push({
          sourceKind: rootSpec.sourceKind,
          sourceId: rootSpec.sourceId,
          rootDir: rootSpec.rootDir,
          existed: false,
        });
        continue;
      }

      if (rootSpec.containmentBaseDir !== undefined) {
        const resolvedBase = realpathSync(rootSpec.containmentBaseDir);
        if (!isContainedWithinRoot(resolvedBase, resolvedRoot)) {
          emitDiagnostic({
            code: "SYMLINK_ESCAPE",
            path: rootSpec.rootDir,
            rootDir: resolvedBase,
            sourceKind: rootSpec.sourceKind,
            message: `Skill root "${rootSpec.rootDir}" escapes base directory "${resolvedBase}".`,
          });
          scannedRoots.push({
            sourceKind: rootSpec.sourceKind,
            sourceId: rootSpec.sourceId,
            rootDir: rootSpec.rootDir,
            existed: true,
          });
          continue;
        }
      } else if (rootLstat.isSymbolicLink()) {
        // Explicit top-level root symlink is allowed when no containmentBaseDir is given;
        // descendants are still strictly confined to `resolvedRoot`.
      }
    } catch (error: unknown) {
      emitDiagnostic({
        code: "READ_ERROR",
        path: rootSpec.rootDir,
        rootDir: rootSpec.rootDir,
        sourceKind: rootSpec.sourceKind,
        message: error instanceof Error ? error.message : String(error),
      });
      scannedRoots.push({
        sourceKind: rootSpec.sourceKind,
        sourceId: rootSpec.sourceId,
        rootDir: rootSpec.rootDir,
        existed: false,
      });
      continue;
    }

    scannedRoots.push({
      sourceKind: rootSpec.sourceKind,
      sourceId: rootSpec.sourceId,
      rootDir: resolvedRoot,
      existed: true,
    });

    const visitedDirs = new Set<string>();

    const scanDirectory = (dirPath: string, depth: number): void => {
      if (depth > MAX_SKILL_SCAN_DEPTH) {
        return;
      }
      if (visitedDirs.has(dirPath)) {
        return;
      }
      visitedDirs.add(dirPath);

      let entries;
      try {
        entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
          compareStrings(a.name, b.name),
        );
      } catch (error: unknown) {
        emitDiagnostic({
          code: "READ_ERROR",
          path: dirPath,
          rootDir: resolvedRoot,
          sourceKind: rootSpec.sourceKind,
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      let foundSkillInCurrentDir = false;

      const skillEntry = entries.find((e) => e.name === "SKILL.md");
      if (skillEntry !== undefined) {
        const candidateSkillFile = join(dirPath, "SKILL.md");
        let resolvedSkillFile: string | undefined;
        try {
          lstatSync(candidateSkillFile);
          resolvedSkillFile = realpathSync(candidateSkillFile);
          if (!isContainedWithinRoot(resolvedRoot, resolvedSkillFile)) {
            emitDiagnostic({
              code: "SYMLINK_ESCAPE",
              path: candidateSkillFile,
              rootDir: resolvedRoot,
              sourceKind: rootSpec.sourceKind,
              message: `SKILL.md symlink "${candidateSkillFile}" escapes skill root "${resolvedRoot}".`,
            });
            resolvedSkillFile = undefined;
          }
        } catch {
          emitDiagnostic({
            code: "SYMLINK_ESCAPE",
            path: candidateSkillFile,
            rootDir: resolvedRoot,
            sourceKind: rootSpec.sourceKind,
            message: `SKILL.md at "${candidateSkillFile}" is a dangling or unreadable symlink.`,
          });
          resolvedSkillFile = undefined;
        }

        if (resolvedSkillFile !== undefined) {
          try {
            const fileStat = statSync(resolvedSkillFile);
            if (!fileStat.isFile()) {
              emitDiagnostic({
                code: "READ_ERROR",
                path: resolvedSkillFile,
                rootDir: resolvedRoot,
                sourceKind: rootSpec.sourceKind,
                message: `SKILL.md at "${resolvedSkillFile}" is not a regular file.`,
              });
            } else if (fileStat.size > maxSkillFileBytes) {
              emitDiagnostic({
                code: "FILE_TOO_LARGE",
                path: resolvedSkillFile,
                rootDir: resolvedRoot,
                sourceKind: rootSpec.sourceKind,
                message: `SKILL.md (${fileStat.size} bytes) exceeds ${maxSkillFileBytes} byte ceiling.`,
              });
            } else {
              const rawContent = readFileSync(resolvedSkillFile, "utf8");
              const parsed = parseSkillMarkdown(rawContent);
              if (!parsed.ok) {
                emitDiagnostic({
                  code: "INVALID_FRONTMATTER",
                  path: resolvedSkillFile,
                  rootDir: resolvedRoot,
                  sourceKind: rootSpec.sourceKind,
                  message: parsed.error,
                });
              } else {
                const sha256 = createHash("sha256")
                  .update(rawContent, "utf8")
                  .digest("hex");
                const bundledScripts = collectBundledScripts(
                  dirPath,
                  resolvedRoot,
                );
                const descriptor: SkillDescriptor = {
                  name: parsed.frontmatter.name,
                  description: parsed.frontmatter.description,
                  triggers: parsed.frontmatter.triggers,
                  sourceKind: rootSpec.sourceKind,
                  sourceId: rootSpec.sourceId,
                  rootDir: resolvedRoot,
                  skillDir: dirPath,
                  skillFilePath: resolvedSkillFile,
                  instructions: parsed.instructions,
                  sha256,
                  bundledScripts,
                  scriptsRequireApproval: true,
                  ...(parsed.frontmatter.version !== undefined
                    ? { version: parsed.frontmatter.version }
                    : {}),
                  ...(parsed.frontmatter.license !== undefined
                    ? { license: parsed.frontmatter.license }
                    : {}),
                  ...(parsed.frontmatter.metadata !== undefined
                    ? { metadata: parsed.frontmatter.metadata }
                    : {}),
                };

                const previous = skillsByName.get(descriptor.name);
                if (previous !== undefined) {
                  emitDiagnostic({
                    code: "DUPLICATE_SKILL",
                    path: resolvedSkillFile,
                    rootDir: resolvedRoot,
                    sourceKind: rootSpec.sourceKind,
                    message: `Skill "${descriptor.name}" (${rootSpec.sourceKind}) shadows earlier definition from ${previous.sourceKind} (${previous.skillFilePath}).`,
                  });
                }
                skillsByName.set(descriptor.name, descriptor);
                foundSkillInCurrentDir = true;
              }
            }
          } catch (error: unknown) {
            emitDiagnostic({
              code: "READ_ERROR",
              path: resolvedSkillFile,
              rootDir: resolvedRoot,
              sourceKind: rootSpec.sourceKind,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }

      if (foundSkillInCurrentDir && dirPath !== resolvedRoot) {
        return;
      }

      for (const entry of entries) {
        if (
          entry.name === "." ||
          entry.name === ".." ||
          entry.name.includes("\0") ||
          entry.name.includes("/") ||
          entry.name.includes("\\")
        ) {
          emitDiagnostic({
            code: "PATH_TRAVERSAL",
            path: join(dirPath, entry.name),
            rootDir: resolvedRoot,
            sourceKind: rootSpec.sourceKind,
            message: `Rejected unsafe entry name "${entry.name}".`,
          });
          continue;
        }
        if (entry.name === "SKILL.md" || SKIPPED_SCAN_DIRS.has(entry.name)) {
          continue;
        }
        const childPath = join(dirPath, entry.name);
        let resolvedChild: string;
        try {
          lstatSync(childPath);
          resolvedChild = realpathSync(childPath);
        } catch {
          emitDiagnostic({
            code: "SYMLINK_ESCAPE",
            path: childPath,
            rootDir: resolvedRoot,
            sourceKind: rootSpec.sourceKind,
            message: `Directory entry "${childPath}" is a dangling or unreadable symlink.`,
          });
          continue;
        }

        if (!isContainedWithinRoot(resolvedRoot, resolvedChild)) {
          emitDiagnostic({
            code: "SYMLINK_ESCAPE",
            path: childPath,
            rootDir: resolvedRoot,
            sourceKind: rootSpec.sourceKind,
            message: `Directory symlink "${childPath}" escapes skill root "${resolvedRoot}".`,
          });
          continue;
        }

        let childStat;
        try {
          childStat = statSync(resolvedChild);
        } catch {
          continue;
        }
        if (childStat.isDirectory()) {
          scanDirectory(resolvedChild, depth + 1);
        }
      }
    };

    scanDirectory(resolvedRoot, 0);
  }

  const skills = [...skillsByName.values()].sort((a, b) =>
    compareStrings(a.name, b.name),
  );

  return {
    skills,
    diagnostics,
    scannedRoots,
  };
}

function formatSingleSkillBlock(skill: SkillDescriptor): string {
  const lines: string[] = [
    `<skill name="${skill.name}" source="${skill.sourceKind}:${skill.sourceId}" sha256="${skill.sha256.slice(0, 12)}">`,
    `Description: ${skill.description}`,
  ];
  if (skill.triggers.length > 0) {
    lines.push(`Triggers: ${skill.triggers.join(", ")}`);
  }
  if (skill.bundledScripts.length > 0) {
    lines.push(
      `Bundled Scripts (APPROVAL REQUIRED — never execute automatically): ${skill.bundledScripts.join(", ")}`,
    );
  }
  if (skill.instructions.length > 0) {
    lines.push("Instructions:");
    lines.push(skill.instructions);
  }
  lines.push("</skill>");
  return lines.join("\n");
}

/**
 * Formats matched/activated `SKILL.md` descriptors for injection exclusively
 * into the trailing turn (`Zone 2` / `Zone 3` tail — NEVER Zone 1 frozen prefix).
 * Enforces a deterministic UTF-8 byte ceiling so prompt size stays bounded.
 *
 * Time Complexity: O(K * M), where K is `skills.length` and M is instruction length.
 * Space Complexity: O(B), bounded by `maxBytes`.
 *
 * @param skills Matched or explicitly activated `SkillDescriptor` entries.
 * @param options Optional UTF-8 byte ceiling (`maxBytes`, default `16384`).
 * @returns Deterministic `[Active Skills]` block, or `""` when `skills` is empty.
 */
export function formatMatchedSkillsForTrailingTurn(
  skills: readonly SkillDescriptor[],
  options: FormatSkillsForTrailingTurnOptions = {},
): string {
  if (skills.length === 0) {
    return "";
  }
  const maxBytes = Math.max(
    256,
    Math.floor(options.maxBytes ?? DEFAULT_TRAILING_SKILLS_MAX_BYTES),
  );
  const header = "[Active Skills]";
  const blocks: string[] = [header];
  let usedBytes = Buffer.byteLength(header, "utf8");

  for (const skill of skills) {
    const block = formatSingleSkillBlock(skill);
    const separatorBytes = 2; // "\n\n"
    const blockBytes = Buffer.byteLength(block, "utf8");
    if (
      blocks.length > 1 &&
      usedBytes + separatorBytes + blockBytes > maxBytes
    ) {
      break;
    }
    if (
      blocks.length === 1 &&
      usedBytes + separatorBytes + blockBytes > maxBytes
    ) {
      const remaining = Math.max(64, maxBytes - usedBytes - separatorBytes);
      blocks.push(truncateUtf8OnCharBoundary(block, remaining));
      break;
    }
    blocks.push(block);
    usedBytes += separatorBytes + blockBytes;
  }

  return blocks.join("\n\n");
}
