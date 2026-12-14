import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computePosixRelativePath,
  extractVaultLinks,
  normalizePosixPath,
  resolvePosixPath,
  rewriteVaultLinks,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import {
  planVaultLinkRewrites,
  rewriteVaultIncomingLinks,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-links-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeManifest(
  sources: readonly SourceRef[],
  id = "links-test-vault",
): VaultManifest {
  return {
    schemaVersion: 1,
    id,
    name: "Links Test Vault",
    createdAt: "2026-12-14T00:00:00.000Z",
    relocationHint: "prompt",
    sources,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Dual-Syntax Link Extraction & Rewriting (@kveria/core)", () => {
  test("extracts Markdown links/images and Obsidian wikilinks/embeds while skipping code, escapes, external schemes, and pure anchors", () => {
    const md = [
      "# Heading",
      "",
      "Wikilinks: [[alpha]], [[dir/beta|Beta Alias]], [[gamma#Section]], [[delta#^blk9|Block]], ![[diagram.png|300]].",
      'Markdown: [Guide](../docs/guide.md#intro), ![Logo](assets/logo.png "Logo"), [Spaced](<my folder/note v2.md#part-1>).',
      "Skip schemes: [Web](https://example.com), [Http](http://example.org), [Mail](mailto:user@example.com), [Kveria](kveria://doc/1), [Data](data:text/plain;base64,SGk=), [Proto](//cdn.example.com/a.js).",
      "Skip anchors: [Local](#Heading), [[#OnlyHeading]], [[#^OnlyBlock]].",
      "Skip escapes: \\[Escaped](ignored.md), \\[[escaped-wiki]], \\![NotAnEmbed](not-embed.md).",
      "Skip inline code: `[[code-wiki]]` and ``[code-md](ignored.md)`` and unclosed `backtick still parses [[after-unclosed]].",
      "```markdown",
      "[[fenced-backtick]] and [fenced](../ignored.md)",
      "```",
      "~~~md",
      "![[fenced-tilde.png]] and ![fenced-img](ignored.png)",
      "~~~",
      "Single-line ```` ```inline``` ```` followed by [[after-inline-fence]].",
    ].join("\n");

    const extracted = extractVaultLinks(md);
    expect(
      extracted.map((link) => ({
        syntax: link.syntax,
        isEmbed: link.isEmbed,
        rawTarget: link.rawTarget,
        anchor: link.anchor,
        label: link.label,
      })),
    ).toEqual([
      {
        syntax: "wikilink",
        isEmbed: false,
        rawTarget: "alpha",
        anchor: null,
        label: null,
      },
      {
        syntax: "wikilink",
        isEmbed: false,
        rawTarget: "dir/beta",
        anchor: null,
        label: "Beta Alias",
      },
      {
        syntax: "wikilink",
        isEmbed: false,
        rawTarget: "gamma",
        anchor: "#Section",
        label: null,
      },
      {
        syntax: "wikilink",
        isEmbed: false,
        rawTarget: "delta",
        anchor: "#^blk9",
        label: "Block",
      },
      {
        syntax: "wikilink",
        isEmbed: true,
        rawTarget: "diagram.png",
        anchor: null,
        label: "300",
      },
      {
        syntax: "markdown",
        isEmbed: false,
        rawTarget: "../docs/guide.md",
        anchor: "#intro",
        label: "Guide",
      },
      {
        syntax: "markdown",
        isEmbed: true,
        rawTarget: "assets/logo.png",
        anchor: null,
        label: "Logo",
      },
      {
        syntax: "markdown",
        isEmbed: false,
        rawTarget: "my folder/note v2.md",
        anchor: "#part-1",
        label: "Spaced",
      },
      {
        syntax: "markdown",
        isEmbed: false,
        rawTarget: "not-embed.md",
        anchor: null,
        label: "NotAnEmbed",
      },
      {
        syntax: "wikilink",
        isEmbed: false,
        rawTarget: "after-unclosed",
        anchor: null,
        label: null,
      },
      {
        syntax: "wikilink",
        isEmbed: false,
        rawTarget: "after-inline-fence",
        anchor: null,
        label: null,
      },
    ]);
  });

  test("preserves wikilink alias/heading/block/embed style and path vs basename disambiguation", () => {
    const source = [
      "Basename: [[old-note|Alias]] and [[old-note#Heading]] and [[old-note#^blk1|Ref]].",
      "Path-no-ext: [[dir/old-note|Path Alias]] and Path-ext: [[dir/old-note.md#sec]].",
      "Embed: ![[assets/old-diagram.png|400]].",
      "Code: `[[old-note|Alias]]`",
      "```",
      "[[old-note|Alias]]",
      "```",
    ].join("\n");

    const renamed = rewriteVaultLinks(source, {
      sourcePath: "notes/index.md",
      moves: [
        { oldPath: "dir/old-note.md", newPath: "new-dir/new-note.md" },
        {
          oldPath: "assets/old-diagram.png",
          newPath: "media/new-diagram.png",
        },
      ],
      knownPaths: [
        "notes/index.md",
        "dir/old-note.md",
        "assets/old-diagram.png",
      ],
    });

    expect(renamed.changed).toBe(true);
    expect(renamed.rewrites).toHaveLength(6);
    expect(renamed.content).toBe(
      [
        "Basename: [[new-note|Alias]] and [[new-note#Heading]] and [[new-note#^blk1|Ref]].",
        "Path-no-ext: [[new-dir/new-note|Path Alias]] and Path-ext: [[new-dir/new-note.md#sec]].",
        "Embed: ![[media/new-diagram.png|400]].",
        "Code: `[[old-note|Alias]]`",
        "```",
        "[[old-note|Alias]]",
        "```",
      ].join("\n"),
    );

    // Disambiguates basename wikilink with path if destination basename collides with another note.
    const ambiguousResult = rewriteVaultLinks("See [[old-note|Alias]].", {
      sourcePath: "notes/index.md",
      moves: [{ oldPath: "dir/old-note.md", newPath: "projects/shared.md" }],
      knownPaths: ["notes/index.md", "dir/old-note.md", "archive/shared.md"],
    });
    expect(ambiguousResult.content).toBe("See [[projects/shared|Alias]].");
  });

  test("rewrites Markdown relative links and images using normalized POSIX relative paths and preserves anchors, queries, and titles", () => {
    const source = [
      "Link: [text](../dir/old-note.md#sec).",
      'Titled: [With Title](../dir/old-note.md?view=full#top "Note Title").',
      "Image: ![Diagram](../assets/arch.png).",
      "Angle: [Spaced](<../dir/old note.md#a>).",
      "External: [Ext](https://example.com) and [Kveria](kveria://vault/doc:1) and [Anchor](#local).",
    ].join("\n");

    const result = rewriteVaultLinks(source, {
      sourcePath: "sub/doc.md",
      moves: [
        { oldPath: "dir/old-note.md", newPath: "new-dir/new-note.md" },
        { oldPath: "assets/arch.png", newPath: "sub/images/arch-v2.png" },
        { oldPath: "dir/old note.md", newPath: "new-dir/new note.md" },
      ],
    });

    expect(result.changed).toBe(true);
    expect(result.content).toBe(
      [
        "Link: [text](../new-dir/new-note.md#sec).",
        'Titled: [With Title](../new-dir/new-note.md?view=full#top "Note Title").',
        "Image: ![Diagram](images/arch-v2.png).",
        "Angle: [Spaced](<../new-dir/new note.md#a>).",
        "External: [Ext](https://example.com) and [Kveria](kveria://vault/doc:1) and [Anchor](#local).",
      ].join("\n"),
    );
  });

  test("updates outgoing relative links when source document itself moves and stays linear on pathological input", () => {
    const movedDocResult = rewriteVaultLinks(
      "Sibling [Keep](sibling.md#s1) and [Moved](old.md).",
      {
        previousSourcePath: "inbox/draft.md",
        sourcePath: "archive/2026/draft.md",
        moves: [{ oldPath: "inbox/old.md", newPath: "projects/new.md" }],
      },
    );
    expect(movedDocResult.content).toBe(
      "Sibling [Keep](../../inbox/sibling.md#s1) and [Moved](../../projects/new.md).",
    );

    expect(normalizePosixPath("a/b/../c/./d.md")).toBe("a/c/d.md");
    expect(resolvePosixPath("notes/sub", "../dir/file.md")).toBe(
      "notes/dir/file.md",
    );
    expect(computePosixRelativePath("sub", "new-dir/new-note.md")).toBe(
      "../new-dir/new-note.md",
    );

    const pathological = "[".repeat(15_000) + "`".repeat(5_000) + " [[ok]]";
    const startMs = performance.now();
    const links = extractVaultLinks(pathological);
    const elapsedMs = performance.now() - startMs;
    expect(links.map((l) => l.rawTarget)).toEqual(["ok"]);
    expect(elapsedMs).toBeLessThan(200);

    // Unclosed Markdown paren/angle/title chains must also stay strictly O(N).
    const unclosedParenChain = `${"[a](".repeat(20_000)}) [tail](ok.md)`;
    const parenStartMs = performance.now();
    const parenLinks = extractVaultLinks(unclosedParenChain);
    expect(performance.now() - parenStartMs).toBeLessThan(200);
    expect(parenLinks.map((l) => l.rawTarget)).toEqual(["ok.md"]);

    const unclosedAngleChain = `${"[a](<".repeat(15_000)} [tail](ok.md)`;
    const angleStartMs = performance.now();
    const angleLinks = extractVaultLinks(unclosedAngleChain);
    expect(performance.now() - angleStartMs).toBeLessThan(200);
    expect(angleLinks.map((l) => l.rawTarget)).toEqual(["ok.md"]);
  });

  test("preserves percent-encoded reserved URL characters (#, ?, %, parens, spaces) in rewritten Markdown destinations", () => {
    const source = [
      "[Hash](dir/a%23b.md#sec)",
      "[Query](dir/q%3F1.md#top)",
      "[Percent](dir/100%25.md)",
      "[Parens](dir/fn%281%29.md#s)",
      "[Combo](dir/a%20b%23c%3Fd%25e%281%29.md#frag)",
      "[NonAscii](dir/%E7%AC%94%E8%AE%B0%231.md#s)",
    ].join("\n");

    const rewritten = rewriteVaultLinks(source, {
      sourcePath: "index.md",
      moves: [
        { oldPath: "dir/a#b.md", newPath: "new/a#b.md" },
        { oldPath: "dir/q?1.md", newPath: "new/q?1.md" },
        { oldPath: "dir/100%.md", newPath: "new/100%.md" },
        { oldPath: "dir/fn(1).md", newPath: "new/fn(1).md" },
        {
          oldPath: "dir/a b#c?d%e(1).md",
          newPath: "new/a b#c?d%e(1).md",
        },
        { oldPath: "dir/笔记#1.md", newPath: "new/笔记#1.md" },
      ],
    });

    expect(rewritten.changed).toBe(true);
    expect(rewritten.content).toBe(
      [
        "[Hash](new/a%23b.md#sec)",
        "[Query](new/q%3F1.md#top)",
        "[Percent](new/100%25.md)",
        "[Parens](new/fn%281%29.md#s)",
        "[Combo](new/a%20b%23c%3Fd%25e%281%29.md#frag)",
        "[NonAscii](new/%E7%AC%94%E8%AE%B0%231.md#s)",
      ].join("\n"),
    );
  });
});

describe("Vault-Level Incoming Link Rewriter (@kveria/storage)", () => {
  test("updates moved file outgoing relative links and root-anchored SourceRef links", () => {
    const dir = makeTempDir();
    const notesRoot = join(dir, "notes");
    mkdirSync(join(notesRoot, "inbox"), { recursive: true });
    mkdirSync(join(notesRoot, "archive", "2026"), { recursive: true });
    mkdirSync(join(notesRoot, "refs"), { recursive: true });

    // Sibling stays in inbox, moved note is already relocated on disk to archive/2026/moved.md.
    writeFileSync(
      join(notesRoot, "inbox", "sibling.md"),
      "# Sibling\n",
      "utf8",
    );
    const movedFilePath = join(notesRoot, "archive", "2026", "moved.md");
    writeFileSync(
      movedFilePath,
      "Outgoing [Sibling](sibling.md#s1) and [Self](moved.md) and [Root](/refs/guide.md#r).\n",
      "utf8",
    );
    const callerPath = join(notesRoot, "refs", "caller.md");
    writeFileSync(
      callerPath,
      "Root [OldRoot](/inbox/moved.md#h) and [Rel](../inbox/moved.md#h).\n",
      "utf8",
    );

    const manifest = makeManifest([
      {
        id: "src-notes",
        label: "Notes",
        rootUri: "./notes",
        access: "read-write",
        includeGlobs: ["**/*.md"],
        excludeGlobs: [],
      },
    ]);

    const res = rewriteVaultIncomingLinks({
      manifest,
      vaultBaseDir: dir,
      moves: [
        {
          oldSourceRefId: "src-notes",
          oldRelativePath: "inbox/moved.md",
          newSourceRefId: "src-notes",
          newRelativePath: "archive/2026/moved.md",
        },
      ],
    });

    expect(res.updatedFiles).toHaveLength(2);
    expect(readFileSync(movedFilePath, "utf8")).toBe(
      "Outgoing [Sibling](../../inbox/sibling.md#s1) and [Self](moved.md) and [Root](/refs/guide.md#r).\n",
    );
    expect(readFileSync(callerPath, "utf8")).toBe(
      "Root [OldRoot](/archive/2026/moved.md#h) and [Rel](../archive/2026/moved.md#h).\n",
    );
  });
  test("updates read-write SourceRefs, skips read-only SourceRefs with clean reporting, and rejects symlinks", () => {
    const dir = makeTempDir();
    const rwNotesRoot = join(dir, "notes");
    const rwArchiveRoot = join(dir, "archive");
    const roExternalRoot = join(dir, "readonly-ref");
    const outsideDir = join(dir, "outside");

    mkdirSync(join(rwNotesRoot, "sub"), { recursive: true });
    mkdirSync(join(rwNotesRoot, "new-dir"), { recursive: true });
    mkdirSync(rwArchiveRoot, { recursive: true });
    mkdirSync(roExternalRoot, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const movedTargetNewPath = join(rwNotesRoot, "new-dir", "new-note.md");
    writeFileSync(movedTargetNewPath, "# New Note\n", "utf8");

    const rwDocPath = join(rwNotesRoot, "sub", "caller.md");
    writeFileSync(
      rwDocPath,
      [
        "See [[old-note|Alias]] and [[dir/old-note#sec]].",
        "Also [Relative](../dir/old-note.md#sec).",
        "```md",
        "[[old-note|Ignored]]",
        "```",
      ].join("\n"),
      "utf8",
    );

    const rwArchiveDocPath = join(rwArchiveRoot, "cross-source.md");
    writeFileSync(
      rwArchiveDocPath,
      "Cross-source [Link](../notes/dir/old-note.md#part) and [[old-note]].\n",
      "utf8",
    );

    const roDocOriginal =
      "Read-only reference to [[old-note|ReadOnlyAlias]] and [Ref](../notes/dir/old-note.md).\n";
    const roDocPath = join(roExternalRoot, "frozen.md");
    writeFileSync(roDocPath, roDocOriginal, "utf8");

    const outsideTarget = join(outsideDir, "secret.md");
    writeFileSync(outsideTarget, "Escaped [[old-note]].\n", "utf8");
    const symlinkedNotePath = join(rwNotesRoot, "symlink-note.md");
    symlinkSync(outsideTarget, symlinkedNotePath);

    const manifest = makeManifest([
      {
        id: "src-notes",
        label: "Notes",
        rootUri: "./notes",
        access: "read-write",
        includeGlobs: ["**/*.md"],
        excludeGlobs: [],
      },
      {
        id: "src-archive",
        label: "Archive",
        rootUri: "./archive",
        access: "read-write",
        includeGlobs: ["**/*.md"],
        excludeGlobs: [],
      },
      {
        id: "src-readonly",
        label: "Reference",
        rootUri: "./readonly-ref",
        access: "read-only",
        includeGlobs: ["**/*.md"],
        excludeGlobs: [],
      },
    ]);

    const moves = [
      {
        oldSourceRefId: "src-notes",
        oldRelativePath: "dir/old-note.md",
        newSourceRefId: "src-notes",
        newRelativePath: "new-dir/new-note.md",
      },
    ];

    // 1. Dry-run planner performs zero writes.
    const plan = planVaultLinkRewrites({
      manifest,
      vaultBaseDir: dir,
      moves,
    });
    expect(plan.dryRun).toBe(true);
    expect(plan.updatedFiles).toHaveLength(2);
    expect(plan.updatedFiles.every((f) => f.written === false)).toBe(true);
    expect(plan.skippedReadOnlyFiles).toHaveLength(1);
    expect(plan.skippedReadOnlyFiles[0]).toMatchObject({
      sourceRefId: "src-readonly",
      relativePath: "frozen.md",
      reason: "source-read-only",
    });
    expect(plan.skippedSymlinkPaths).toContain(symlinkedNotePath);
    expect(readFileSync(rwDocPath, "utf8")).toContain("[[old-note|Alias]]");

    // 2. Apply rewrites: read-write files updated, read-only & symlinked files untouched.
    const applied = rewriteVaultIncomingLinks({
      manifest,
      vaultBaseDir: dir,
      moves,
    });
    expect(applied.dryRun).toBe(false);
    expect(applied.updatedFiles).toHaveLength(2);
    expect(applied.updatedFiles.every((f) => f.written === true)).toBe(true);
    expect(applied.totalRewritesApplied).toBe(5);
    expect(applied.skippedReadOnlyFiles).toHaveLength(1);
    expect(applied.totalRewritesSkippedReadOnly).toBe(2);
    expect(applied.skippedSymlinkPaths).toContain(symlinkedNotePath);

    expect(readFileSync(rwDocPath, "utf8")).toBe(
      [
        "See [[new-note|Alias]] and [[new-dir/new-note#sec]].",
        "Also [Relative](../new-dir/new-note.md#sec).",
        "```md",
        "[[old-note|Ignored]]",
        "```",
      ].join("\n"),
    );

    expect(readFileSync(rwArchiveDocPath, "utf8")).toBe(
      "Cross-source [Link](../notes/new-dir/new-note.md#part) and [[new-note]].\n",
    );

    expect(readFileSync(roDocPath, "utf8")).toBe(roDocOriginal);
    expect(readFileSync(outsideTarget, "utf8")).toBe("Escaped [[old-note]].\n");
  });
});
