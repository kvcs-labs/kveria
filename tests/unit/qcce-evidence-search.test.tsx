import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildKveriaAnchorUri,
  createDefaultProfile,
  resolveVaultStoragePaths,
} from "@kveria/core";
import {
  EditorState,
  EditorView,
  jumpToK5CitationSpan,
  k5CitationHighlightExtension,
  k5CitationHighlightField,
  utf16OffsetToUtf8,
  utf8ByteLength,
} from "@kveria/editor";
import { openKvcsVaultLedger, openVaultDatabase } from "@kveria/storage";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  CommandPaletteDialog,
  DEFAULT_QCCE_MAX_CARDS,
  EvidenceInspector,
  QcceEvidenceControls,
  VaultGrepDialog,
  buildK5SpanFromQuote,
  estimateEvidenceSynthesis,
  getWorkbenchTranslations,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const originalFetch = globalThis.fetch;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-qcce-ui-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`Missing IPC handler for ${channel}`);
      }
      return await handler({}, payload);
    },
  };
  return { ipcMain, ipcRenderer };
}

function createHeadlessEditorHarness(initialDoc: string): {
  getState: () => EditorState;
  view: EditorView;
} {
  let state = EditorState.create({
    doc: initialDoc,
    extensions: [k5CitationHighlightExtension],
  });
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      state = state.update(spec).state;
    },
    focus() {},
  } as unknown as EditorView;
  return {
    getState: () => state,
    view,
  };
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("QCCE Evidence Search End-to-End, L0 Banner, Filter Popover & AI Handoff", () => {
  test("1. kveria:qcce:query IPC returns L0 keyword fallback metadata and ranked K-5 / kveria://anchor cards", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const notesDir = join(tempDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    const specNotePath = join(notesDir, "offsets.md");
    const specText =
      "# K-5 Offsets\n\nQuantum Anchor preserves exact UTF-8 byte offsets.\n";
    writeFileSync(specNotePath, specText, "utf8");

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T10:00:00.000Z",
    });
    try {
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      registerIpcHandlers(ipcMain, host);
      const api = createKveriaPreloadApi(ipcRenderer);

      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
        vaultName: "Research Vault",
        vaultRootUri: notesDir,
      });

      // 1) L0-only vault (FTS5 chunks present, 0 L1 assertions): degrades cleanly with $0 cost & K-5 spans.
      const l0Res = await api.queryQcce({
        vaultId: "research-vault",
        question: "Quantum Anchor",
        maxCards: 20,
        locale: "en",
      });
      expect(l0Res.coverageTier).toBe("L0_INDEXED");
      expect(l0Res.degradedToL0KeywordOnly).toBe(true);
      expect(l0Res.localQueryCostUsd).toBe(0);
      expect(l0Res.asOfCommitSeq).toBe(1);
      expect(l0Res.headCommitSeq).toBe(1);
      expect(l0Res.l0FallbackNotice).toBeTruthy();
      expect(l0Res.evidenceCards.length).toBeGreaterThanOrEqual(1);
      const l0Card = l0Res.evidenceCards[0]!;
      expect(l0Card.origin).toBe("l0-fts5");
      expect(l0Card.sourceRefId).toBe("primary-notes");
      expect(l0Card.targetKind).toBe("note");
      expect(l0Card.k5Span).toBeDefined();
      expect(l0Card.k5Span!.quoteSha256).toHaveLength(64);

      // 2) Add an L1 KVCS commit with a kveria://anchor visual target + a note assertion and verify horizon filtering.
      const storagePaths = resolveVaultStoragePaths("research-vault", env);
      const db = await openVaultDatabase({
        filename: storagePaths.databaseFile,
        nowIso: () => "2026-12-14T10:05:00.000Z",
      });
      const ledger = await openKvcsVaultLedger({
        repoId: "research-vault",
        database: db,
        nowIso: () => "2026-12-14T10:05:00.000Z",
      });
      try {
        const locators = db.listAllLocators();
        const specLocator = locators.find((l) =>
          l.relativePath.endsWith("offsets.md"),
        );
        expect(specLocator).toBeDefined();

        const quote = "Quantum Anchor";
        const charStart = specText.indexOf(quote);
        const charEnd = charStart + quote.length;
        const anchorUri = buildKveriaAnchorUri({
          docId: specLocator!.docId,
          pageOrEntry: "4",
          normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.15 },
          anchorId: "anc-quantum-p4",
        });

        ledger.appendCommit({
          ops: [
            {
              op_id: "op:ent:qa",
              op_kind: "ADD_ENTITY",
              scope_id: "scope:main",
              target_id: "ent:qa",
              payload: { entity_id: "ent:qa", entity_type: "concept" },
              op_order: 0,
            },
            {
              op_id: "op:name:qa",
              op_kind: "ADD_NAME",
              scope_id: "scope:main",
              target_id: "name:qa",
              payload: {
                name_id: "name:qa",
                entity_id: "ent:qa",
                display_text: "Quantum Anchor",
                name_kind: "canonical",
              },
              evidence: {
                doc_id: specLocator!.docId,
                char_start: charStart,
                char_end: charEnd,
                quote,
                quote_sha256: ledger.core.sha256Hex(quote),
              },
              op_order: 1,
            },
            {
              op_id: "op:ast:qa-note",
              op_kind: "ADD_ASSERTION",
              scope_id: "scope:main",
              target_id: "ast:qa-note",
              payload: {
                assertion_id: "ast:qa-note",
                subject_id: "ent:qa",
                predicate: "preserves",
                object_ref: "UTF-8 byte offsets",
                epistemic_status: "asserted",
                effective_from: "2026-12-10",
              },
              evidence: {
                doc_id: specLocator!.docId,
                char_start: charStart,
                char_end: charEnd,
                quote,
                quote_sha256: ledger.core.sha256Hex(quote),
              },
              op_order: 2,
            },
            {
              op_id: "op:ast:qa-visual",
              op_kind: "ADD_ASSERTION",
              scope_id: "scope:main",
              target_id: "ast:qa-visual",
              payload: {
                assertion_id: "ast:qa-visual",
                subject_id: "ent:qa",
                predicate: "anchored_at",
                object_ref: "Page 4",
                epistemic_status: "asserted",
                effective_from: "2026-12-10",
              },
              evidence: {
                doc_id: specLocator!.docId,
                block_id: anchorUri,
                char_start: charStart,
                char_end: charEnd,
                quote,
                quote_sha256: ledger.core.sha256Hex(quote),
              },
              op_order: 3,
            },
          ],
        });
      } finally {
        ledger.close();
        db.close();
      }

      const l1Res = await api.queryQcce({
        vaultId: "research-vault",
        question: "Quantum Anchor",
        maxCards: 20,
        locale: "en",
      });
      expect(l1Res.coverageTier).not.toBe("L0_INDEXED");
      expect(l1Res.degradedToL0KeywordOnly).toBe(false);
      expect(l1Res.localQueryCostUsd).toBe(0);
      expect(l1Res.asOfCommitSeq).toBe(2);
      expect(l1Res.headCommitSeq).toBe(2);
      expect(l1Res.evidenceCards.some((c) => c.targetKind === "note")).toBe(
        true,
      );
      const visualCard = l1Res.evidenceCards.find(
        (c) => c.targetKind === "visual",
      );
      expect(visualCard).toBeDefined();
      expect(visualCard?.sourceRefId).toBe("primary-notes");
      expect(visualCard?.visualAnchorUri).toContain("kveria://anchor/");
      expect(visualCard?.visualAnchorId).toBe("anc-quantum-p4");
      expect(visualCard?.pageIndex).toBe(3);

      // Horizon filter maxRevealOrdinal=0 filters both L1 cards and future L0 chunks cleanly.
      const asOfZero = await api.queryQcce({
        vaultId: "research-vault",
        question: "Quantum Anchor",
        maxRevealOrdinal: 0,
        maxCards: 5,
      });
      expect(asOfZero.qcce.cards).toHaveLength(0);
      expect(asOfZero.asOfCommitSeq).toBe(0);
      expect(asOfZero.degradedToL0KeywordOnly).toBe(true);
      expect(asOfZero.ftsHits).toHaveLength(0);
      expect(asOfZero.evidenceCards).toHaveLength(0);

      // Horizon filter maxRevealOrdinal=1 includes commit #1 L0 chunks while hiding commit #2 L1 cards.
      const asOfOne = await api.queryQcce({
        vaultId: "research-vault",
        question: "Quantum Anchor",
        maxRevealOrdinal: 1,
        maxCards: 5,
      });
      expect(asOfOne.qcce.cards).toHaveLength(0);
      expect(asOfOne.asOfCommitSeq).toBe(1);
      expect(asOfOne.degradedToL0KeywordOnly).toBe(true);
      expect(asOfOne.evidenceCards.length).toBeGreaterThanOrEqual(1);

      // String asOf date before vault creation resolves asOfCommitSeq=0 cleanly.
      const asOfPastDate = await api.queryQcce({
        vaultId: "research-vault",
        question: "Quantum Anchor",
        asOf: "2026-12-01",
        maxCards: 5,
      });
      expect(asOfPastDate.asOfCommitSeq).toBe(0);
      expect(asOfPastDate.evidenceCards).toHaveLength(0);

      // String asOf date on/after commit timestamps resolves asOfCommitSeq=2.
      const asOfCurrentDate = await api.queryQcce({
        vaultId: "research-vault",
        question: "Quantum Anchor",
        asOf: "2026-12-14",
        maxCards: 5,
      });
      expect(asOfCurrentDate.asOfCommitSeq).toBe(2);
      expect(asOfCurrentDate.degradedToL0KeywordOnly).toBe(false);
    } finally {
      host.dispose();
    }
  });

  test("2. store.runQcceQuery dispatches IPC with stale-response guard and forwards Option 4A filters", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    expect(store.getState().qcceMaxCards).toBe(DEFAULT_QCCE_MAX_CARDS);
    expect(store.getState().qcceAsOfInput).toBe("");
    expect(store.getState().qcceLocalQueryCostUsd).toBe(0);

    const recordedRequests: unknown[] = [];
    let resolveSlow: ((value: unknown) => void) | undefined;
    let callIdx = 0;

    (globalThis as { window?: unknown }).window = {
      kveria: {
        queryQcce: (req: unknown) => {
          callIdx += 1;
          recordedRequests.push(req);
          if (callIdx === 1) {
            return new Promise((resolve) => {
              resolveSlow = resolve;
            });
          }
          return Promise.resolve({
            vaultId: store.getState().activeVault!.id,
            coverageTier: "L0_INDEXED",
            degradedToL0KeywordOnly: true,
            l0FallbackNotice:
              "Keyword match only (semantic graph not extracted yet)",
            localQueryCostUsd: 0,
            asOfCommitSeq: 2,
            headCommitSeq: 4,
            horizon: 2,
            evidenceCards: [
              {
                id: "fast-card-1",
                title: "fast-note.md",
                targetKind: "note",
                status: "grounded",
                sourceId: "doc-fast",
                sourcePath:
                  "$KVERIA_VAULT_PATH/quickstart/notes/quickstart-note.md",
                quote: "exact UTF-8 offsets",
                quoteSha256: "a".repeat(64),
                origin: "l0-fts5",
              },
            ],
          });
        },
      },
    };

    const slowPromise = store.getState().runQcceQuery({
      question: "stale query",
    });
    const fastResult = await store.getState().runQcceQuery({
      question: "fresh query",
      asOfInput: "2",
      maxCards: 12,
    });

    resolveSlow?.({
      vaultId: store.getState().activeVault!.id,
      coverageTier: "L1_COMPLETE",
      degradedToL0KeywordOnly: false,
      l0FallbackNotice: null,
      localQueryCostUsd: 0,
      asOfCommitSeq: 4,
      headCommitSeq: 4,
      horizon: null,
      evidenceCards: [
        {
          id: "stale-card-should-drop",
          title: "stale.md",
          targetKind: "note",
          status: "grounded",
          sourceId: "doc-stale",
          sourcePath: "/vault/stale.md",
          quote: "stale",
          quoteSha256: "b".repeat(64),
        },
      ],
    });

    expect(await slowPromise).toBeNull();
    expect(fastResult).not.toBeNull();
    expect(store.getState().qcceLastQuery).toBe("fresh query");
    expect(store.getState().qcceCoverageTier).toBe("L0_INDEXED");
    expect(store.getState().qcceDegradedToL0KeywordOnly).toBe(true);
    expect(store.getState().qcceAsOfCommitSeq).toBe(2);
    expect(store.getState().evidenceCards.map((c) => c.id)).toEqual([
      "fast-card-1",
    ]);
    expect(recordedRequests[1]).toEqual({
      vaultId: store.getState().activeVault!.id,
      question: "fresh query",
      maxCards: 12,
      maxRevealOrdinal: 2,
      locale: "en",
    });

    // Timestamp As-of forwards string `asOf` without `maxRevealOrdinal`.
    await store.getState().runQcceQuery({
      question: "date query",
      asOfInput: "2026-12-01",
      maxCards: 20,
    });
    expect(recordedRequests[2]).toEqual({
      vaultId: store.getState().activeVault!.id,
      question: "date query",
      maxCards: 20,
      asOf: "2026-12-01",
      locale: "en",
    });
  });

  test("3. renders $0 badge, honest L0 fallback banner, and Option 4A progressive-disclosure filter popover in en and zh-CN", () => {
    const enT = getWorkbenchTranslations("en");
    const zhT = getWorkbenchTranslations("zh-CN");

    // Collapsed by default: popover hidden, zero KVCS jargon visible.
    const collapsedHtml = renderToStaticMarkup(
      <QcceEvidenceControls
        locale="en"
        query="offsets"
        asOfInput=""
        maxCards={20}
        loading={false}
        error={null}
        lastQuery="offsets"
        coverageTier="L0_INDEXED"
        degradedToL0KeywordOnly
        l0FallbackNotice={enT.qcceL0FallbackBanner}
        localQueryCostUsd={0}
        asOfCommitSeq={0}
        cards={[]}
        profile={null}
        airGapped={false}
        onQueryChange={() => undefined}
        onAsOfInputChange={() => undefined}
        onMaxCardsChange={() => undefined}
        onSearch={() => undefined}
        onSynthesizeWithAi={() => undefined}
      />,
    );
    expect(collapsedHtml).toContain(
      'data-testid="kveria-qcce-local-cost-badge"',
    );
    expect(collapsedHtml).toContain("$0 · Local Query");
    expect(collapsedHtml).toContain('data-testid="kveria-qcce-l0-banner"');
    expect(collapsedHtml).toContain(
      "Keyword match only (semantic graph not extracted yet)",
    );
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain(
      'data-testid="kveria-qcce-filter-popover"',
    );
    expect(collapsedHtml).not.toContain("KVCS");
    expect(collapsedHtml).not.toContain("revealOrdinal");

    // Expanded filter popover shows plain-language Point in time (As-of) & Max results.
    const expandedEn = renderToStaticMarkup(
      <QcceEvidenceControls
        locale="en"
        query="offsets"
        asOfInput="2026-12-01"
        maxCards={20}
        loading={false}
        error={null}
        lastQuery="offsets"
        coverageTier="L0_INDEXED"
        degradedToL0KeywordOnly
        l0FallbackNotice={enT.qcceL0FallbackBanner}
        localQueryCostUsd={0}
        asOfCommitSeq={0}
        cards={[]}
        profile={null}
        airGapped={false}
        defaultFilterOpen
        onQueryChange={() => undefined}
        onAsOfInputChange={() => undefined}
        onMaxCardsChange={() => undefined}
        onSearch={() => undefined}
        onSynthesizeWithAi={() => undefined}
      />,
    );
    expect(expandedEn).toContain('aria-expanded="true"');
    expect(expandedEn).toContain('data-testid="kveria-qcce-filter-popover"');
    expect(expandedEn).toContain("Point in time (As-of)");
    expect(expandedEn).toContain("Max results");
    expect(expandedEn).not.toContain("KVCS");

    const expandedZh = renderToStaticMarkup(
      <EvidenceInspector
        locale="zh-CN"
        cards={[]}
        activeFilter="all"
        onFilterChange={() => undefined}
        onJumpToCard={() => undefined}
        onRunRecovery={() => undefined}
        qcceQuery="语义"
        qcceLastQuery="语义"
        qcceCoverageTier="L0_INDEXED"
        qcceDegradedToL0KeywordOnly
        qcceL0FallbackNotice={zhT.qcceL0FallbackBanner}
        onRunQcceQuery={() => undefined}
        onSynthesizeWithAi={() => undefined}
      />,
    );
    expect(expandedZh).toContain("$0 · 本地免费查询");
    expect(expandedZh).toContain("仅关键词匹配（语义图谱尚未提取）");
    expect(expandedZh).toContain("使用 AI 综合回答");
  });

  test("4. click-to-jump navigates across notes to exact K-5 UTF-8 span (jumpToK5CitationSpan) and kveria://anchor visual targets", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const cjkDoc = "# 检索测试\n\nPrefix 🚀 QCCE_TARGET_SPAN suffix.\n";
    const quote = "QCCE_TARGET_SPAN";
    const span = buildK5SpanFromQuote(cjkDoc, quote, "doc-cjk-target");

    const visualUri = buildKveriaAnchorUri({
      docId: "doc-comic-1",
      pageOrEntry: "2",
      normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.2 },
      anchorId: "demo-anchor-ocr-2",
    });

    store.setState((prev) => ({
      ...prev,
      activeTabId: "evidence",
      explorerSources: [
        ...prev.explorerSources,
        {
          id: "note-cjk-target",
          parentId: null,
          name: "cjk-target.md",
          path: "$KVERIA_VAULT_PATH/quickstart/notes/cjk-target.md",
          kind: "note",
          status: "synced",
          sourceRefId: "primary-notes",
          documentText: cjkDoc,
        },
      ],
      evidenceCards: [
        {
          id: "card-cjk-jump",
          title: "CJK Offset Target",
          targetKind: "note",
          status: "grounded",
          sourceId: "note-cjk-target",
          sourcePath: "$KVERIA_VAULT_PATH/quickstart/notes/cjk-target.md",
          quote,
          quoteSha256: span.quoteSha256,
          k5Span: span,
          docTitle: "cjk-target.md",
          origin: "qcce-l1",
        },
        {
          id: "card-visual-uri",
          title: "Comic Visual Anchor",
          targetKind: "visual",
          status: "grounded",
          sourceId: "media-kvcs-chronicles",
          sourcePath:
            "$KVERIA_VAULT_PATH/quickstart/media/kvcs-chronicles-ch1.cbz",
          quote: "Page 2 speech bubble",
          quoteSha256: "c".repeat(64),
          visualAnchorUri: visualUri,
          docTitle: "kvcs-chronicles-ch1.cbz",
          origin: "qcce-l1",
        },
      ],
    }));

    // Jump to cross-note K-5 span.
    store.getState().jumpToEvidenceCard("card-cjk-jump");
    expect(store.getState().activeTabId).toBe("notes");
    expect(store.getState().activeNotePath).toBe(
      "$KVERIA_VAULT_PATH/quickstart/notes/cjk-target.md",
    );
    expect(store.getState().activeDocumentText).toBe(cjkDoc);
    expect(store.getState().activeCitationSpan).toEqual(span);

    // Verify CodeMirror jumpToK5CitationSpan highlights & selects exact UTF-16 range.
    const harness = createHeadlessEditorHarness(cjkDoc);
    const jumpResult = jumpToK5CitationSpan(
      harness.view,
      store.getState().activeCitationSpan!,
    );
    expect(jumpResult.valid).toBe(true);
    const expectedFrom = cjkDoc.indexOf(quote);
    const expectedTo = expectedFrom + quote.length;
    expect(harness.getState().selection.main.from).toBe(expectedFrom);
    expect(harness.getState().selection.main.to).toBe(expectedTo);
    expect(utf16OffsetToUtf8(cjkDoc, expectedFrom)).toBe(
      utf8ByteLength(cjkDoc.slice(0, expectedFrom)),
    );
    expect(harness.getState().field(k5CitationHighlightField).size).toBe(1);

    // Jump to visual card with kveria://anchor/... URI.
    store.getState().jumpToEvidenceCard("card-visual-uri");
    expect(store.getState().activeTabId).toBe("reader");
    expect(store.getState().activeVisualAnchorId).toBe("demo-anchor-ocr-2");
    expect(store.getState().readerCurrentPage).toBe(1);
  });

  test("5. Synthesize with AI prepares pendingSynthesisContext, navigates to Agents, and never auto-calls LLMs", async () => {
    let fetchCallCount = 0;
    globalThis.fetch = (() => {
      fetchCallCount += 1;
      return Promise.reject(new Error("Should never call LLM automatically"));
    }) as unknown as typeof fetch;

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // In-memory browser fallback query populates ranked L0 cards.
    const queryResult = await store.getState().runQcceQuery({
      question: "UTF-8 offsets",
    });
    expect(queryResult).not.toBeNull();
    expect(queryResult!.cards.length).toBeGreaterThanOrEqual(1);
    expect(fetchCallCount).toBe(0);

    // Local / no cloud provider configured -> $0 local estimate.
    const localEstimate = estimateEvidenceSynthesis(
      store.getState().evidenceCards,
      store.getState().profile,
      false,
    );
    expect(localEstimate.isLocalProvider).toBe(true);
    expect(localEstimate.estimatedCostUsd).toBe(0);

    // Cloud provider configured (non-air-gapped) -> non-zero USD estimate.
    const cloudProfile = {
      ...createDefaultProfile({ locale: "en", theme: "light" }),
      activeProviderId: "cloud-1",
      providers: [
        {
          id: "cloud-1",
          kind: "builtin" as const,
          modelId: "claude-sonnet",
          endpointUrl: "https://api.example.com/v1",
          credentialKeyRef: "kveria.test.key",
        },
      ],
    };
    const cloudEstimate = estimateEvidenceSynthesis(
      store.getState().evidenceCards,
      cloudProfile,
      false,
    );
    expect(cloudEstimate.isLocalProvider).toBe(false);
    expect(cloudEstimate.estimatedCostUsd).toBeGreaterThan(0);

    // Triggering Synthesize with AI hands off cleanly without any fetch call.
    const handoff = store.getState().handoffEvidenceToAgentSynthesis();
    expect(handoff).not.toBeNull();
    expect(fetchCallCount).toBe(0);
    expect(store.getState().activeTabId).toBe("agents");
    expect(store.getState().pendingSynthesisContext?.cards.length).toBe(
      handoff!.cards.length,
    );
    expect(store.getState().pendingSynthesisContext?.promptPreview).toContain(
      "Question: UTF-8 offsets",
    );

    const agentsHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(agentsHtml).toContain('data-testid="kveria-agents-synthesis-queue"');
    expect(agentsHtml).toContain("Prepared Evidence Synthesis Prompt");
    expect(agentsHtml).toContain("No model was called automatically");

    store.getState().clearPendingSynthesisContext();
    expect(store.getState().pendingSynthesisContext).toBeNull();
  });

  test("6. Unified 3-tier search integrates Quick Open, Exact Text Grep, and Ask Vault in VaultGrepDialog and CommandPaletteDialog", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // VaultGrepDialog with 0 exact matches shows "Ask Your Vault Instead" trigger.
    const grepEmptyHtml = renderToStaticMarkup(
      <VaultGrepDialog
        open
        locale="en"
        query="how does relocation work"
        mode="literal"
        caseSensitive={false}
        loading={false}
        error={null}
        result={{
          matches: [],
          totalMatches: 0,
          truncated: false,
          searchedFiles: 2,
          skippedBinaryFiles: 0,
          skippedOversizeFiles: 0,
        }}
        searchTier="grep"
        onSearchTierChange={() => undefined}
        onOpenQuickOpen={() => undefined}
        onClose={() => undefined}
        onQueryChange={() => undefined}
        onModeChange={() => undefined}
        onCaseSensitiveChange={() => undefined}
        onSearch={() => undefined}
        onSelectMatch={() => undefined}
      />,
    );
    expect(grepEmptyHtml).toContain(
      'data-testid="kveria-search-tier-switcher"',
    );
    expect(grepEmptyHtml).toContain(
      'data-testid="kveria-search-tier-quick-open"',
    );
    expect(grepEmptyHtml).toContain('data-testid="kveria-search-tier-grep"');
    expect(grepEmptyHtml).toContain('data-testid="kveria-search-tier-qcce"');
    expect(grepEmptyHtml).toContain(
      'data-testid="kveria-vault-grep-ask-instead"',
    );

    // Opening QCCE search dialog renders Ask Vault mode with $0 badge & ranked cards.
    store.getState().openQcceSearchDialog("offsets");
    const qcceDialogHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(qcceDialogHtml).toContain('data-search-tier="qcce"');
    expect(qcceDialogHtml).toContain(
      'data-testid="kveria-qcce-dialog-results"',
    );
    expect(qcceDialogHtml).toContain(
      'data-testid="kveria-qcce-local-cost-badge"',
    );
    expect(qcceDialogHtml).toContain(
      'data-testid="kveria-qcce-synthesize-button"',
    );

    // CommandPaletteDialog in quick-open mode exposes Exact Text & Ask Vault switchers.
    const quickOpenHtml = renderToStaticMarkup(
      <CommandPaletteDialog
        open
        locale="en"
        mode="quick-open"
        items={[]}
        onClose={() => undefined}
        onSwitchToExactGrep={() => undefined}
        onSwitchToAskVault={() => undefined}
      />,
    );
    expect(quickOpenHtml).toContain('data-testid="kveria-palette-tier-grep"');
    expect(quickOpenHtml).toContain('data-testid="kveria-palette-tier-qcce"');
  });

  test("7. Live Electron host integration: scanVaultTree -> queryQcce -> jumpToEvidenceCard -> readNote resolves real disk path without FILE_NOT_FOUND", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const notesDir = join(tempDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    const alphaDiskPath = join(notesDir, "alpha.md");
    writeFileSync(
      alphaDiskPath,
      "# Alpha Overview\n\nInitial landing note.\n",
      "utf8",
    );
    const targetSubdir = join(notesDir, "nested");
    mkdirSync(targetSubdir, { recursive: true });
    const targetDiskPath = join(targetSubdir, "target-spec.md");
    const targetDiskText =
      "# Target Spec\n\nLive Electron BRIDGE_SPAN_NEEDLE resolves via sourceRefId.\n";
    writeFileSync(targetDiskPath, targetDiskText, "utf8");

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T11:00:00.000Z",
    });
    try {
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      registerIpcHandlers(ipcMain, host);
      const api = createKveriaPreloadApi(ipcRenderer);

      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
        vaultName: "Electron Live Vault",
        vaultRootUri: notesDir,
      });

      const readCalls: string[] = [];
      (globalThis as { window?: unknown }).window = {
        kveria: {
          ...api,
          readNote: async (req: {
            readonly vaultId?: string;
            readonly filePath: string;
          }) => {
            readCalls.push(req.filePath);
            return await api.readNote(req);
          },
        },
      };

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().hydrateFromBridge(alphaDiskPath);
      expect(store.getState().activeVault?.id).toBe("electron-live-vault");
      expect(store.getState().activeNotePath).not.toBe(targetDiskPath);
      readCalls.length = 0;

      const qcceRes = await store.getState().runQcceQuery({
        question: "BRIDGE_SPAN_NEEDLE",
      });
      expect(qcceRes).not.toBeNull();
      expect(qcceRes!.cards.length).toBeGreaterThanOrEqual(1);
      const targetCard = qcceRes!.cards.find((c) =>
        c.quote.includes("BRIDGE_SPAN_NEEDLE"),
      );
      expect(targetCard).toBeDefined();
      expect(targetCard?.sourceRefId).toBe("primary-notes");

      // Jump must resolve explorer node `node:primary-notes:nested/target-spec.md` -> real disk path -> readNote.
      store.getState().jumpToEvidenceCard(targetCard!.id);
      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(readCalls.some((p) => p.endsWith("target-spec.md"))).toBe(true);
      expect(store.getState().activeTabId).toBe("notes");
      expect(store.getState().activeNotePath).toContain("target-spec.md");
      expect(store.getState().activeDocumentText).toBe(targetDiskText);
      expect(store.getState().activeCitationSpan?.quote).toContain(
        "BRIDGE_SPAN_NEEDLE",
      );
    } finally {
      host.dispose();
    }
  });
});
