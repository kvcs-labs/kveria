import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createQuickstartVaultManifest,
  type VaultManifest,
} from "@kveria/core";
import { collectLeaves } from "@kveria/panel-wm";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  AgentChatPanel,
  ContextInspectorPanel,
  DocumentInspectorPanel,
  buildDocumentProperties,
  buildK5SpanFromQuote,
  computeDocumentBacklinks,
  type AgentContextInspectUiState,
  type AgentContextSnapshotUi,
  type ContextInspectPromptRevisionItem,
  type ContextInspectSessionResult,
  type ContextInspectSnapshotResult,
  type EvidenceCard,
  type VaultExplorerNode,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

const ACTIVE_PATH = "$KVERIA_VAULT_PATH/quickstart/notes/target.md";
const SOURCE_PATH = "$KVERIA_VAULT_PATH/quickstart/notes/source.md";
const TARGET_DOC_TEXT = [
  "# Target Heading",
  "",
  "Some body words for target.",
  "",
  "## Sub Heading",
].join("\n");

function makeExplorerSources(): readonly VaultExplorerNode[] {
  return [
    {
      id: "src-notes",
      parentId: null,
      name: "Notes",
      path: "$KVERIA_VAULT_PATH/quickstart/notes",
      kind: "folder",
      status: "synced",
      sourceRefId: "primary-notes",
      expanded: true,
      children: [
        {
          id: "note-target",
          parentId: "src-notes",
          name: "target.md",
          path: ACTIVE_PATH,
          kind: "note",
          status: "synced",
          sourceRefId: "primary-notes",
          documentText: TARGET_DOC_TEXT,
        },
        {
          id: "note-source",
          parentId: "src-notes",
          name: "source.md",
          path: SOURCE_PATH,
          kind: "note",
          status: "relocated",
          sourceRefId: "primary-notes",
          documentText:
            "See [[target]] for context and [relative](../notes/target.md).",
        },
      ],
    },
  ];
}

function makeEvidenceCard(): EvidenceCard {
  return {
    id: "ev-target-1",
    title: "Target Evidence",
    targetKind: "note",
    status: "grounded",
    sourceId: "note-target",
    sourcePath: ACTIVE_PATH,
    quote: "body words",
    quoteSha256: "a".repeat(64),
    k5Span: buildK5SpanFromQuote(
      TARGET_DOC_TEXT,
      "body words",
      "doc-target-id",
    ),
  };
}

function makeVault(): VaultManifest {
  return createQuickstartVaultManifest(
    "Inspector Vault",
    "$KVERIA_VAULT_PATH/quickstart",
  );
}

function expectDetailsCollapsed(html: string, testId: string): void {
  const index = html.indexOf(`data-testid="${testId}"`);
  expect(index).toBeGreaterThanOrEqual(0);
  const openIndex = html.lastIndexOf("<details", index);
  expect(openIndex).toBeGreaterThanOrEqual(0);
  const endIndex = html.indexOf(">", openIndex);
  const openTag = html.slice(openIndex, endIndex + 1);
  expect(openTag).not.toContain(" open");
}

function makeSnapshot(
  overrides: Partial<AgentContextSnapshotUi> = {},
): AgentContextSnapshotUi {
  const base: AgentContextSnapshotUi = {
    id: "snap-1",
    sessionId: "sess-inspect-1",
    turnId: "turn-1",
    runtimeKind: "builtin",
    adapterId: null,
    zone1aBytes: 256,
    zone1bBytes: 128,
    zone1Bytes: 385,
    zone2Bytes: 320,
    zone3Bytes: 512,
    zone1BudgetBytes: 4096,
    zone2BudgetBytes: 2048,
    zone3BudgetBytes: 1024,
    zone1Sha256: "b".repeat(64),
    pinnedRevisionId: "c".repeat(64),
    citedSpans: [
      {
        docId: "doc-target-id",
        title: "notes/target.md",
        charStart: 12,
        charEnd: 45,
        sha256: "d".repeat(64),
      },
    ],
    spilledBlobCount: 1,
    spilledBlobHashes: ["e".repeat(64)],
    compactionAction: "truncate",
    bytesBefore: 1200,
    bytesAfter: 400,
    contextRefId: "ref-1",
    previewBlobSha256: "f".repeat(64),
    estimatedInputTokens: 210,
    estimatedCostUsd: 0.02,
    inputTokens: 1000,
    outputTokens: 100,
    cachedTokens: 600,
    actualCostUsd: 0.0085,
    cacheHitSavingsUsd: 0.0045,
    billingMode: "api",
    status: "completed",
    createdAt: "2026-12-15T08:00:00.000Z",
    updatedAt: "2026-12-15T08:00:01.000Z",
    contentRedacted: true,
  };
  return { ...base, ...overrides };
}

function makePromptRevision(
  overrides: Partial<ContextInspectPromptRevisionItem> = {},
): ContextInspectPromptRevisionItem {
  return {
    sha256: "c".repeat(64),
    parentRevisionSha256: "1".repeat(64),
    authorKind: "human",
    status: "approved",
    rationale: "Baseline policy",
    zone1aBytes: 256,
    zone1bBytes: 128,
    compiledBytes: 384,
    approvedBy: "reviewer-1",
    approvedAt: "2026-12-15T07:00:00.000Z",
    createdAt: "2026-12-15T07:00:00.000Z",
    isActive: false,
    isPendingBoundary: false,
    isPinnedToSession: false,
    diffSummary: {
      addedCount: 1,
      removedCount: 1,
      unchangedCount: 2,
      addedLines: ["Always cite grounded spans."],
      removedLines: ["Prefer brief answers."],
    },
    rules: ["Prefer grounded Vault citations.", "Stay concise."],
    ...overrides,
  };
}

function makeSessionResult(
  overrides: Partial<ContextInspectSessionResult> = {},
): ContextInspectSessionResult {
  const snapshot = makeSnapshot();
  const base: ContextInspectSessionResult = {
    vaultId: "quickstart",
    sessionId: "sess-inspect-1",
    contentRedacted: true,
    pinnedPromptRevisionSha256: "c".repeat(64),
    activePromptRevisionSha256: "2".repeat(64),
    pendingBoundaryRevisionSha256: null,
    snapshots: [snapshot],
    compactionLogs: [
      {
        id: "clog-1",
        sessionId: "sess-inspect-1",
        turnId: "turn-1",
        droppedFromTurnId: "turn-0",
        droppedToTurnId: "turn-0",
        freedBytes: 800,
        summaryBlobSha256: null,
        zone1Bytes: 385,
        zone2Bytes: 320,
        zone3Bytes: 512,
        cachedTokens: 600,
        compactionAction: "truncate",
        spilledBlobCount: 1,
        bytesBefore: 1200,
        bytesAfter: 400,
        createdAt: "2026-12-15T08:00:00.500Z",
      },
    ],
    promptRevisions: [
      makePromptRevision({
        sha256: "c".repeat(64),
        status: "approved",
        isPinnedToSession: true,
        isActive: false,
        rationale: "Pinned baseline",
      }),
      makePromptRevision({
        sha256: "2".repeat(64),
        parentRevisionSha256: "c".repeat(64),
        status: "approved",
        isPinnedToSession: false,
        isActive: true,
        rationale: "Newer policy",
      }),
    ],
    totals: {
      snapshotCount: 1,
      totalEstimatedCostUsd: 0.02,
      totalActualCostUsd: 0.0085,
      totalCacheHitSavingsUsd: 0.0045,
      totalInputTokens: 1000,
      totalOutputTokens: 100,
      totalCachedTokens: 600,
      totalSpilledBlobs: 1,
      compactionCount: 1,
      totalFreedBytes: 800,
    },
  };
  return { ...base, ...overrides };
}

function makeSnapshotResult(
  overrides: Partial<ContextInspectSnapshotResult> = {},
): ContextInspectSnapshotResult {
  return {
    vaultId: "quickstart",
    sessionId: "sess-inspect-1",
    turnId: "turn-1",
    contentRedacted: true,
    snapshot: makeSnapshot(),
    compactionLogs: [],
    contextRefs: [
      {
        id: "ref-1",
        kind: "compaction",
        byteLength: 512,
        blobSha256: "e".repeat(64),
        spanSha256: "9".repeat(64),
        toolNames: ["vault_search"],
        touchedDocs: ["notes/target.md"],
        docIds: ["doc-target-id"],
        commitIds: ["commit-1"],
        summary: "[REDACTED]",
        createdAt: "2026-12-15T08:00:00.500Z",
      },
    ],
    toolCalls: [
      {
        id: "tc-1",
        toolName: "vault_search",
        callId: "call-1",
        status: "ok",
        durationMs: 12,
        inputPreview: "[REDACTED]",
        outputPreview: "[REDACTED]",
        blobSha256: null,
        createdAt: "2026-12-15T08:00:00.250Z",
      },
    ],
    ...overrides,
  };
}

function seedInspectionState(
  store: ReturnType<typeof createWorkbenchStore>,
  sessionId: string,
  session: ContextInspectSessionResult,
  snapshot: ContextInspectSnapshotResult,
  options: {
    readonly redactContent: boolean;
    readonly selectedTurnId?: string;
    readonly rollbackNotice?: string | null;
  },
): AgentContextInspectUiState {
  const value: AgentContextInspectUiState = {
    loading: false,
    error: null,
    session,
    selectedTurnId: options.selectedTurnId ?? snapshot.turnId,
    snapshot,
    snapshotLoading: false,
    rollbackBusyRevisionId: null,
    rollbackNotice: options.rollbackNotice ?? null,
    rollbackError: null,
  };
  store.setState({
    contextInspectRedactContent: options.redactContent,
    contextInspectBySessionId: { [sessionId]: value },
  });
  return value;
}

describe("Document Inspector Sidebar (Outline / Backlinks / Properties)", () => {
  test("reader media documents resolve explorer properties and avoid stale note outline", () => {
    const mediaSources: readonly VaultExplorerNode[] = [
      {
        id: "src-media",
        parentId: null,
        name: "reader-media",
        path: "/vault/reader-media",
        kind: "folder",
        status: "synced",
        sourceRefId: "reader-media",
        expanded: true,
        children: [
          {
            id: "media-comic",
            parentId: "src-media",
            name: "comic.cbz",
            path: "/vault/reader-media/comic.cbz",
            kind: "media",
            status: "synced",
            sourceRefId: "reader-media",
          },
        ],
      },
    ];
    const properties = buildDocumentProperties({
      documentText: "",
      activeNotePath: "comic.cbz",
      explorerSources: mediaSources,
      evidenceCards: [],
    });
    expect(properties.kind).toBe("media");
    expect(properties.sourceRefId).toBe("reader-media");
    expect(properties.status).toBe("synced");

    const html = renderToStaticMarkup(
      <DocumentInspectorPanel
        locale="en"
        activeVault={makeVault()}
        activeTabId="reader"
        documentText=""
        activeNotePath="comic.cbz"
        explorerSources={mediaSources}
        evidenceCards={[]}
        groundedCardCount={0}
        onSelectHeading={() => undefined}
        onJumpToEvidenceCard={() => undefined}
        onOpenBacklink={() => undefined}
      />,
    );
    expect(html).toContain("Outline is available for Markdown notes.");
    expect(html).not.toContain("KVCS K-5 Character Offset Specification");
    expect(html).toContain("comic.cbz");
  });

  test("renders ARIA tabs with Outline default, derived backlinks, and document properties", () => {
    const sources = makeExplorerSources();
    const evidenceCards = [makeEvidenceCard()];
    const baseProps = {
      locale: "en" as const,
      activeVault: makeVault(),
      documentText: TARGET_DOC_TEXT,
      activeNotePath: ACTIVE_PATH,
      explorerSources: sources,
      evidenceCards,
      groundedCardCount: 1,
      onSelectHeading: () => undefined,
      onJumpToEvidenceCard: () => undefined,
      onOpenBacklink: () => undefined,
    };

    const outlineHtml = renderToStaticMarkup(
      <DocumentInspectorPanel {...baseProps} />,
    );
    expect(outlineHtml).toContain('data-testid="kveria-document-inspector"');
    expect(outlineHtml).toContain('aria-label="Document Inspector"');
    expect(outlineHtml).toContain('aria-label="Document Inspector sections"');
    expect(outlineHtml).toContain(
      'data-testid="kveria-document-inspector-tab-outline"',
    );
    expect(outlineHtml).toMatch(
      /data-testid="kveria-document-inspector-tab-outline"[^>]*aria-selected="true"/,
    );
    expect(outlineHtml).toContain("# Target Heading");
    expect(outlineHtml).toContain("## Sub Heading");
    expect(outlineHtml).toContain(
      'data-testid="kveria-document-inspector-tab-backlinks"',
    );
    expect(outlineHtml).toContain(
      'data-testid="kveria-document-inspector-tab-properties"',
    );

    const backlinks = computeDocumentBacklinks(ACTIVE_PATH, sources);
    expect(backlinks).toHaveLength(2);
    expect(backlinks.every((item) => item.sourcePath === SOURCE_PATH)).toBe(
      true,
    );
    expect(backlinks.map((item) => item.rawTarget).sort()).toEqual([
      "../notes/target.md",
      "target",
    ]);

    const backlinksHtml = renderToStaticMarkup(
      <DocumentInspectorPanel {...baseProps} initialTab="backlinks" />,
    );
    expect(backlinksHtml).toMatch(
      /data-testid="kveria-document-inspector-tab-backlinks"[^>]*aria-selected="true"/,
    );
    expect(backlinksHtml).toContain("Backlinks (2)");
    expect(backlinksHtml).toContain("source.md");
    expect(backlinksHtml).toContain("L1");
    expect(backlinksHtml).toContain("See [[target]]");

    const properties = buildDocumentProperties({
      documentText: TARGET_DOC_TEXT,
      activeNotePath: ACTIVE_PATH,
      explorerSources: sources,
      evidenceCards,
    });
    expect(properties.kind).toBe("note");
    expect(properties.docId).toBe("doc-target-id");
    expect(properties.sourceRefId).toBe("primary-notes");
    expect(properties.status).toBe("synced");
    expect(properties.headingCount).toBe(2);
    expect(properties.wordCount).toBeGreaterThan(0);

    const propertiesHtml = renderToStaticMarkup(
      <DocumentInspectorPanel {...baseProps} initialTab="properties" />,
    );
    expect(propertiesHtml).toMatch(
      /data-testid="kveria-document-inspector-tab-properties"[^>]*aria-selected="true"/,
    );
    expect(propertiesHtml).toContain("Document Properties");
    expect(propertiesHtml).toContain(ACTIVE_PATH);
    expect(propertiesHtml).toContain("doc-target-id");
    expect(propertiesHtml).toContain("Markdown note");
    expect(propertiesHtml).toContain("primary-notes");
    expect(propertiesHtml).toContain("synced");
    expect(propertiesHtml).toContain('data-testid="kveria-inspector-words"');
    expect(propertiesHtml).toContain("Target Evidence");
  });

  test("renders the right sidebar as Document Inspector instead of the Context Inspector", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain('data-testid="kveria-document-inspector"');
    expect(html).not.toContain('data-testid="kveria-context-inspector"');
  });
});

describe("Two-Layer Context Inspector UI, Redact Toggle, Rollback, Compaction & ACP", () => {
  test("renders Built-in Layer 1 summary, collapsed Layer 2 audit, zone meters, revision diff/rollback, compaction timeline, cache comparison, and redacted display", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const sessionId = store.getState().activeAgentSessionId;
    const session = makeSessionResult({ sessionId });
    const snapshot = makeSnapshotResult({ sessionId });
    seedInspectionState(store, sessionId, session, snapshot, {
      redactContent: true,
    });

    const html = renderToStaticMarkup(
      <ContextInspectorPanel
        state={store.getState()}
        sessionId={sessionId}
        variant="panel"
      />,
    );

    expect(html).toContain('data-testid="kveria-context-inspector"');
    expect(html).toContain("Layer 1 · Summary");
    expect(html).toContain("Layer 2 · Byte &amp; Cache Audit");
    expect(html).toContain('data-testid="kveria-context-layer1"');
    expectDetailsCollapsed(html, "kveria-context-layer2");
    expect(html).toContain("$0.0200");
    expect(html).toContain("$0.0085");
    expect(html).toContain("$0.0045");
    expect(html).toContain("600 cached / 1000 input tokens");
    expect(html).toContain("Cache read ratio: 60%");
    expect(html).toContain("notes/target.md");
    expect(html).toContain("[12..45]");

    for (const meter of ["zone1a", "zone1b", "zone2", "zone3"]) {
      expect(html).toContain(`data-testid="kveria-context-${meter}-meter"`);
    }
    expect(html).toContain('max="4096"');
    expect(html).toContain('max="2048"');
    expect(html).toContain('max="1024"');
    expect(html).toContain("b".repeat(64));
    expect(html).toContain("cccccccccccc");
    expect(html).toContain("+1 / -1 lines (2 unchanged)");
    expect(html).toContain(
      `data-testid="kveria-context-revision-rollback-${"c".repeat(64)}"`,
    );
    expect(html).toContain(
      `data-testid="kveria-context-revision-diff-${"c".repeat(64)}"`,
    );
    expectDetailsCollapsed(
      html,
      `kveria-context-revision-diff-${"c".repeat(64)}`,
    );
    expect(html).not.toContain("Baseline policy");
    expect(html).not.toContain("Prefer grounded Vault citations.");
    expect(html).toContain("[REDACTED]");
    expect(html).toContain("Truncate");
    expect(html).toContain("1200 B → 400 B · freed 800 B");
    expect(html).toContain('data-testid="kveria-context-cache-comparison"');
    expect(html).toContain(
      'data-testid="kveria-context-estimated-input-tokens"',
    );
    expect(html).toContain("210");
    expect(html).toContain(
      'data-testid="kveria-context-provider-cached-tokens"',
    );
    expect(html).toContain("600");
    expect(html).toContain('data-testid="kveria-context-raw-redacted"');
    expect(html).not.toContain('data-testid="kveria-context-raw-preview"');

    // Redact toggle is ON by default and reflects switch semantics.
    expect(html).toMatch(
      /<button(?=[^>]*data-testid="kveria-context-redact-toggle")(?=[^>]*role="switch")(?=[^>]*aria-checked="true")[^>]*>/,
    );
    expect(html).toContain("Content redacted");
  });

  test("enforces display-side Redact guard and keeps raw preview collapsed when redaction is off", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const sessionId = store.getState().activeAgentSessionId;
    const rawPreview = {
      zone1aText: "SYSTEM_PREFIX_RAW_TEXT",
      zone1bText: "POLICY_RULE_RAW_TEXT",
      zone2Text: "SNAPSHOT_RAW_TEXT",
      zone3Text: "USER_CONFIDENTIAL_RAW_TEXT",
      compiledPromptText: "COMPILED_PROMPT_RAW_TEXT",
    };
    const snapshot = makeSnapshotResult({
      sessionId,
      contentRedacted: false,
      snapshot: makeSnapshot({
        sessionId,
        contentRedacted: false,
        rawPreview,
      }),
    });
    const session = makeSessionResult({
      sessionId,
      contentRedacted: false,
      promptRevisions: [
        makePromptRevision({
          sha256: "c".repeat(64),
          isPinnedToSession: true,
          rationale: "Unredacted rationale",
          diffSummary: {
            addedCount: 1,
            removedCount: 0,
            unchangedCount: 0,
            addedLines: ["Unredacted added rule."],
            removedLines: [],
          },
          rules: ["Unredacted added rule."],
        }),
      ],
    });

    // Even if stale unredacted data is present, the UI guard suppresses raw text while Redact is ON.
    seedInspectionState(store, sessionId, session, snapshot, {
      redactContent: true,
    });
    const guardedHtml = renderToStaticMarkup(
      <ContextInspectorPanel
        state={store.getState()}
        sessionId={sessionId}
        variant="panel"
      />,
    );
    expect(guardedHtml).toContain('data-testid="kveria-context-raw-redacted"');
    expect(guardedHtml).not.toContain("USER_CONFIDENTIAL_RAW_TEXT");
    expect(guardedHtml).not.toContain("Unredacted added rule.");
    expect(guardedHtml).not.toContain("Unredacted rationale");
    expect(guardedHtml).toContain("[REDACTED]");
    expect(guardedHtml).toContain(
      `data-testid="kveria-context-revision-rules-hidden-${"c".repeat(64)}"`,
    );

    seedInspectionState(store, sessionId, session, snapshot, {
      redactContent: false,
    });
    const visibleHtml = renderToStaticMarkup(
      <ContextInspectorPanel
        state={store.getState()}
        sessionId={sessionId}
        variant="panel"
      />,
    );
    expect(visibleHtml).toContain('data-testid="kveria-context-raw-preview"');
    expectDetailsCollapsed(visibleHtml, "kveria-context-raw-preview");
    expect(visibleHtml).toContain("USER_CONFIDENTIAL_RAW_TEXT");
    expect(visibleHtml).toContain("COMPILED_PROMPT_RAW_TEXT");
    expect(visibleHtml).toContain("Unredacted added rule.");
    expect(visibleHtml).toContain("Content visible locally");
    expect(visibleHtml).toMatch(
      /<button(?=[^>]*data-testid="kveria-context-redact-toggle")(?=[^>]*role="switch")(?=[^>]*aria-checked="false")[^>]*>/,
    );
  });

  test("renders honest ACP Layer 1 activity summary and avoids fabricated byte-level Zone meters", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const sessionId = "sess-acp-inspect";
    const acpSnapshot = makeSnapshot({
      id: "snap-acp",
      sessionId,
      turnId: "turn-acp-1",
      runtimeKind: "acp",
      adapterId: "acp-mock",
      zone1aBytes: 0,
      zone1bBytes: 0,
      zone1Bytes: 0,
      zone2Bytes: 0,
      zone3Bytes: 96,
      zone1BudgetBytes: null,
      zone2BudgetBytes: null,
      zone3BudgetBytes: null,
      zone1Sha256: null,
      pinnedRevisionId: null,
      citedSpans: [
        {
          docId: "acp-note.md",
          title: "acp-note.md",
          charStart: 0,
          charEnd: 0,
          sha256: "8".repeat(64),
        },
      ],
      spilledBlobCount: 1,
      compactionAction: "spill",
      bytesBefore: 96,
      bytesAfter: 96,
      estimatedInputTokens: 24,
      estimatedCostUsd: null,
      inputTokens: 350,
      outputTokens: 70,
      cachedTokens: 310,
      actualCostUsd: null,
      cacheHitSavingsUsd: null,
      billingMode: "acp-reported",
    });
    const session: ContextInspectSessionResult = {
      vaultId: "quickstart",
      sessionId,
      contentRedacted: true,
      pinnedPromptRevisionSha256: null,
      activePromptRevisionSha256: "2".repeat(64),
      pendingBoundaryRevisionSha256: null,
      snapshots: [acpSnapshot],
      compactionLogs: [],
      promptRevisions: [],
      totals: {
        snapshotCount: 1,
        totalEstimatedCostUsd: 0,
        totalActualCostUsd: 0,
        totalCacheHitSavingsUsd: 0,
        totalInputTokens: 350,
        totalOutputTokens: 70,
        totalCachedTokens: 310,
        totalSpilledBlobs: 1,
        compactionCount: 0,
        totalFreedBytes: 0,
      },
    };
    const snapshotResult: ContextInspectSnapshotResult = {
      vaultId: "quickstart",
      sessionId,
      turnId: "turn-acp-1",
      contentRedacted: true,
      snapshot: acpSnapshot,
      compactionLogs: [],
      contextRefs: [],
      toolCalls: [
        {
          id: "tc-acp-1",
          toolName: "write_note",
          callId: "call-acp-1",
          status: "completed",
          durationMs: 8,
          inputPreview: "[REDACTED]",
          outputPreview: "[REDACTED]",
          blobSha256: null,
          createdAt: "2026-12-15T08:15:00.000Z",
        },
      ],
    };
    seedInspectionState(store, sessionId, session, snapshotResult, {
      redactContent: true,
    });

    const html = renderToStaticMarkup(
      <ContextInspectorPanel state={store.getState()} sessionId={sessionId} />,
    );
    expect(html).toContain("External ACP");
    expect(html).toContain("ACP Reported Usage");
    expect(html).toContain("[External Subscription / ACP Managed]");
    expect(html).not.toContain("$0.0000");
    expect(html).toContain("acp-note.md");
    expect(html).toContain("310 cached / 350 input tokens");
    expect(html).toContain('data-testid="kveria-context-acp-layer2-notice"');
    expect(html).toContain('data-testid="kveria-context-acp-activity"');
    expect(html).toContain(
      'data-testid="kveria-context-acp-no-byte-telemetry"',
    );
    expect(html).toContain("write_note");
    for (const meter of ["zone1a", "zone1b", "zone2", "zone3"]) {
      expect(html).not.toContain(`data-testid="kveria-context-${meter}-meter"`);
    }
    expect(html).not.toContain('data-testid="kveria-context-zone1-sha256"');
    expect(html).not.toContain('data-testid="kveria-context-zone-meters"');
  });

  test("treats built-in snapshots with provider adapterId as Built-in (not External ACP)", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const sessionId = "sess-builtin-inspect";
    const builtInSnapshot = makeSnapshot({
      id: "snap-builtin",
      sessionId,
      turnId: "turn-builtin-1",
      runtimeKind: "builtin",
      adapterId: "opencode-go",
      billingMode: "local-free",
    });
    const session: ContextInspectSessionResult = {
      vaultId: "quickstart",
      sessionId,
      contentRedacted: true,
      pinnedPromptRevisionSha256: null,
      activePromptRevisionSha256: "2".repeat(64),
      pendingBoundaryRevisionSha256: null,
      snapshots: [builtInSnapshot],
      compactionLogs: [],
      promptRevisions: [],
      totals: {
        snapshotCount: 1,
        totalEstimatedCostUsd: 0,
        totalActualCostUsd: 0,
        totalCacheHitSavingsUsd: 0,
        totalInputTokens: 1000,
        totalOutputTokens: 100,
        totalCachedTokens: 600,
        totalSpilledBlobs: 1,
        compactionCount: 0,
        totalFreedBytes: 0,
      },
    };
    const snapshotResult: ContextInspectSnapshotResult = {
      vaultId: "quickstart",
      sessionId,
      turnId: "turn-builtin-1",
      contentRedacted: true,
      snapshot: builtInSnapshot,
      compactionLogs: [],
      contextRefs: [],
      toolCalls: [],
    };
    seedInspectionState(store, sessionId, session, snapshotResult, {
      redactContent: true,
    });
    const html = renderToStaticMarkup(
      <ContextInspectorPanel state={store.getState()} sessionId={sessionId} />,
    );
    expect(html).toContain("Built-in Agent");
    expect(html).not.toContain("External ACP");
    expect(html).not.toContain("ACP Reported Usage");
    expect(html).not.toContain(
      'data-testid="kveria-context-acp-no-byte-telemetry"',
    );
  });

  test("wires bridge inspect redaction, turn selection, rollback action, and standalone panel opening", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    const sessionId = store.getState().activeAgentSessionId;
    const oldRevisionSha = "c".repeat(64);

    const inspectSessionCalls: Array<{
      readonly vaultId?: string;
      readonly sessionId: string;
      readonly redactContent?: boolean;
    }> = [];
    const inspectSnapshotCalls: Array<{
      readonly turnId: string;
      readonly redactContent?: boolean;
    }> = [];
    const rollbackCalls: Array<{
      readonly revisionId: string;
      readonly sessionId?: string;
      readonly applyImmediately?: boolean;
    }> = [];

    const makeSessionResponse = (redacted: boolean) => {
      const snap = makeSnapshot({
        sessionId,
        contentRedacted: redacted,
        rawPreview: redacted
          ? undefined
          : {
              zone1aText: "safe?",
              zone1bText: "",
              zone2Text: "",
              zone3Text: "RAW_PROMPT_WHEN_UNREDACTED",
            },
      });
      return makeSessionResult({
        sessionId,
        contentRedacted: redacted,
        snapshots: [snap],
      });
    };
    const makeSnapshotResponse = (turnId: string, redacted: boolean) =>
      makeSnapshotResult({
        sessionId,
        turnId,
        contentRedacted: redacted,
        snapshot: makeSnapshot({
          sessionId,
          turnId,
          contentRedacted: redacted,
          rawPreview: redacted
            ? undefined
            : {
                zone1aText: "safe?",
                zone1bText: "",
                zone2Text: "",
                zone3Text: "RAW_PROMPT_WHEN_UNREDACTED",
              },
        }),
      });

    (globalThis as { window?: unknown }).window = {
      kveria: {
        inspectContextSession: (req: {
          vaultId?: string;
          sessionId: string;
          redactContent?: boolean;
        }) => {
          inspectSessionCalls.push(req);
          return Promise.resolve(
            makeSessionResponse(req.redactContent !== false),
          );
        },
        inspectContextSnapshot: (req: {
          turnId: string;
          redactContent?: boolean;
        }) => {
          inspectSnapshotCalls.push(req);
          return Promise.resolve(
            makeSnapshotResponse(req.turnId, req.redactContent !== false),
          );
        },
        rollbackPromptRevision: (req: {
          revisionId: string;
          sessionId?: string;
          applyImmediately?: boolean;
        }) => {
          rollbackCalls.push(req);
          return Promise.resolve({
            vaultId: "quickstart",
            revisionId: req.revisionId,
            activeRevisionSha256: req.revisionId,
            pendingNextBoundaryRevisionSha256: null,
            appliedImmediately: req.applyImmediately !== false,
            sessionId: req.sessionId,
            reason: "User-initiated prompt revision rollback",
          });
        },
      },
    };

    await store.getState().loadContextInspection(sessionId);
    expect(inspectSessionCalls.at(-1)?.redactContent).toBe(true);
    expect(inspectSnapshotCalls.at(-1)?.redactContent).toBe(true);
    expect(
      store.getState().contextInspectBySessionId[sessionId]?.session
        ?.contentRedacted,
    ).toBe(true);

    await store.getState().setContextInspectRedactContent(false, sessionId);
    expect(store.getState().contextInspectRedactContent).toBe(false);
    expect(inspectSessionCalls.at(-1)?.redactContent).toBe(false);
    expect(inspectSnapshotCalls.at(-1)?.redactContent).toBe(false);
    const unredactedState =
      store.getState().contextInspectBySessionId[sessionId];
    expect(unredactedState?.session?.contentRedacted).toBe(false);
    expect(unredactedState?.snapshot?.snapshot.rawPreview?.zone3Text).toContain(
      "RAW_PROMPT_WHEN_UNREDACTED",
    );

    await store.getState().selectContextInspectTurn("turn-1", sessionId);
    expect(inspectSnapshotCalls.at(-1)?.turnId).toBe("turn-1");

    const ok = await store
      .getState()
      .rollbackContextPromptRevision(oldRevisionSha, sessionId);
    expect(ok).toBe(true);
    expect(rollbackCalls).toHaveLength(1);
    expect(rollbackCalls[0]).toMatchObject({
      revisionId: oldRevisionSha,
      sessionId,
      applyImmediately: true,
    });
    expect(
      store.getState().contextInspectBySessionId[sessionId]?.rollbackNotice,
    ).toContain("cccccccccccc");
    // Rollback triggers a fresh session + snapshot inspection refresh.
    expect(inspectSessionCalls.length).toBeGreaterThanOrEqual(3);

    // Standalone Panel-WM Context Inspector panel is opened via the store action.
    expect(
      collectLeaves(store.getState().workspaceLayout.root).some((leaf) =>
        leaf.tabs.some((tab) => tab.kind === "inspector"),
      ),
    ).toBe(false);
    store.getState().openContextInspectorPanel(sessionId);
    expect(
      collectLeaves(store.getState().workspaceLayout.root).some((leaf) =>
        leaf.tabs.some((tab) => tab.kind === "inspector"),
      ),
    ).toBe(true);
  });

  test("Agent Panel header badge reflects usage and opens the Context Inspector popover shell", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");
    const sessionId = store.getState().activeAgentSessionId;
    store.getState().handleAgentStreamEvent({
      type: "usage_actual",
      runId: "run-badge-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      usage: {
        promptTokens: 280,
        completionTokens: 64,
        totalTokens: 344,
      },
      estimatedActualUsd: 0,
      cumulativeSessionUsd: 0,
      timestamp: "2026-12-15T06:00:00.600Z",
    });

    const html = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} sessionId={sessionId} />,
    );
    expect(html).toContain('data-testid="kveria-agent-context-badge"');
    expect(html).toContain("344 tok");
    expect(html).toMatch(
      /data-testid="kveria-agent-context-badge"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/,
    );
    expect(html).not.toContain('data-testid="kveria-agent-context-popover"');

    // Standalone panel rendering uses the same two-layer component under KveriaApp.
    store.getState().openContextInspectorPanel(sessionId);
    const shellHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(shellHtml).toContain('data-testid="kveria-context-inspector"');
  });
});
