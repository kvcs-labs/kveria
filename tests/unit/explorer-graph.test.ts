import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_PROFILE_AVATAR,
  MAX_AVATAR_IMAGE_DATA_URL_LENGTH,
  createDefaultProfile,
  normalizeProfileConfig,
} from "@kveria/core";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  validateProfileUpdateRequest,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { StreamdownMathView, renderTexToSvgDataUrl } from "@kveria/editor";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  KnowledgeGraphModel,
  MemoryDataSource,
  VaultExplorer,
  VaultGraphView,
  buildVaultKnowledgeGraphData,
  computeDeterministic2dGraphLayout,
  computeLabelLodTier,
  isValidCompleteAsOfTimestamp,
  searchOfflineEmojis,
  type GraphProjectionSnapshot,
} from "../../apps/desktop/src/workbench/index.ts";

const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-explorer-graph-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  return {
    ipcMain: {
      handle(channel, handler) {
        handlers.set(channel, handler);
      },
    },
    ipcRenderer: {
      invoke(channel, payload) {
        const handler = handlers.get(channel);
        if (handler === undefined) {
          return Promise.reject(
            new Error(`No IPC handler registered for "${channel}".`),
          );
        }
        return Promise.resolve(handler({}, payload));
      },
      on() {
        return this;
      },
      removeListener() {
        return this;
      },
    },
  };
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Explorer Modes, Profile Avatar, Knowledge Graph, and Streamdown TeX", () => {
  test("1. normalizes ProfileConfig avatar, itemCustomizations, fileGroups, and explorerViewMode safely", () => {
    const defProfile = createDefaultProfile({ locale: "en", theme: "dark" });
    expect(defProfile.avatar).toEqual(DEFAULT_PROFILE_AVATAR);
    expect(defProfile.itemCustomizations).toEqual({});
    expect(defProfile.fileGroups).toEqual([]);
    expect(defProfile.explorerViewMode).toBe("tree");

    const normalized = normalizeProfileConfig({
      id: "default",
      avatar: {
        kind: "image",
        value: "data:image/svg+xml,<svg onload=alert(1)>",
        accentSeed: "rose",
      },
      explorerViewMode: "invalid-mode",
      itemCustomizations: {
        "notes/a.md": {
          iconKind: "emoji",
          iconValue: "🧠",
          colorToken: "teal",
        },
        "notes/bad-svg.md": {
          iconKind: "image",
          iconValue: "data:image/svg+xml;base64,PHN2Zz4=",
        },
      },
      fileGroups: [
        {
          id: "research-cluster",
          name: "Research Cluster",
          colorToken: "emerald",
          iconEmoji: "🔬",
          memberPaths: ["notes/a.md", "media/b.cbz", "notes/a.md"],
        },
        {
          id: "bad id with spaces",
          name: "Ignored",
          colorToken: "indigo",
          memberPaths: [],
        },
      ],
    });

    // Unsafe SVG avatar falls back to safe initials while keeping valid accentSeed.
    expect(normalized.avatar).toEqual({
      kind: "initials",
      value: "KV",
      accentSeed: "rose",
    });
    expect(normalized.explorerViewMode).toBe("tree");
    expect(normalized.itemCustomizations?.["notes/a.md"]).toEqual({
      iconKind: "emoji",
      iconValue: "🧠",
      colorToken: "teal",
    });
    expect(normalized.itemCustomizations?.["notes/bad-svg.md"]).toBeUndefined();
    expect(normalized.fileGroups).toHaveLength(1);
    expect(normalized.fileGroups?.[0]?.memberPaths).toEqual([
      "notes/a.md",
      "media/b.cbz",
    ]);
  });

  test("2. Electron IPC validateProfileUpdateRequest and handleProfileUpdate persist and guard avatar/customizations/groups", async () => {
    // Reject prototype pollution, SVG URLs, javascript: URLs, control chars, oversized images.
    const pollutedPayload = JSON.parse(
      '{"itemCustomizations":{"__proto__":{"iconKind":"emoji","iconValue":"🚀"}}}',
    ) as unknown;
    expect(() => validateProfileUpdateRequest(pollutedPayload)).toThrow(
      /prototype-pollution/i,
    );

    expect(() =>
      validateProfileUpdateRequest({
        avatar: {
          kind: "image",
          value: "data:image/svg+xml;base64,PHN2Zz4=",
        },
      }),
    ).toThrow();

    expect(() =>
      validateProfileUpdateRequest({
        avatar: {
          kind: "emoji",
          value: "javascript:alert(1)",
        },
      }),
    ).toThrow();

    expect(() =>
      validateProfileUpdateRequest({
        avatar: {
          kind: "image",
          value: `data:image/png;base64,${"A".repeat(MAX_AVATAR_IMAGE_DATA_URL_LENGTH + 10)}`,
        },
      }),
    ).toThrow();

    expect(() =>
      validateProfileUpdateRequest({
        itemCustomizations: {
          "notes/x.md": { iconKind: "emoji", iconValue: "bad\u0001char" },
        },
      }),
    ).toThrow();

    expect(() =>
      validateProfileUpdateRequest({
        explorerViewMode: "matrix-3d",
      }),
    ).toThrow();

    // Valid IPC update persists cleanly on disk across profile:update -> profile:get.
    const tempDir = makeTempDir();
    const env = {
      HOME: tempDir,
      XDG_CONFIG_HOME: join(tempDir, "cfg"),
      XDG_DATA_HOME: join(tempDir, "data"),
      XDG_STATE_HOME: join(tempDir, "state"),
      XDG_CACHE_HOME: join(tempDir, "cache"),
      KVERIA_VAULT_PATH: join(tempDir, "vaults"),
    };
    const host = createKveriaMainHost({ env });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    await api.completeOnboarding({
      locale: "en",
      theme: "light",
      createQuickstart: false,
      avatar: { kind: "emoji", value: "🦉", accentSeed: "teal" },
    });

    const initial = await api.getProfile();
    expect(initial.profile?.avatar).toEqual({
      kind: "emoji",
      value: "🦉",
      accentSeed: "teal",
    });

    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const updated = await api.updateProfile({
      avatar: { kind: "image", value: tinyPng, accentSeed: "emerald" },
      explorerViewMode: "clusters",
      itemCustomizations: {
        "$KVERIA_VAULT_PATH/quickstart/notes/guide.md": {
          iconKind: "emoji",
          iconValue: "🚀",
          colorToken: "amber",
        },
      },
      fileGroups: [
        {
          id: "core-specs",
          name: "Core Specs",
          colorToken: "indigo",
          iconEmoji: "📚",
          collapsed: false,
          memberPaths: ["$KVERIA_VAULT_PATH/quickstart/notes/guide.md"],
        },
      ],
    });

    expect(updated.profile.avatar).toEqual({
      kind: "image",
      value: tinyPng,
      accentSeed: "emerald",
    });
    expect(updated.profile.explorerViewMode).toBe("clusters");
    expect(updated.profile.fileGroups).toHaveLength(1);
    expect(
      updated.profile.itemCustomizations?.[
        "$KVERIA_VAULT_PATH/quickstart/notes/guide.md"
      ]?.iconValue,
    ).toBe("🚀");

    const fetched = await api.getProfile();
    expect(fetched.profile?.explorerViewMode).toBe("clusters");
    expect(fetched.profile?.fileGroups?.[0]?.name).toBe("Core Specs");
  });

  test("3. offline unicode-emoji-json search returns curated picks and slug/name matches", () => {
    const quick = searchOfflineEmojis("", 16);
    expect(quick).toHaveLength(16);
    expect(quick.some((item) => item.emoji === "📚")).toBe(true);

    const rockets = searchOfflineEmojis("rocket", 12);
    expect(rockets.some((item) => item.emoji === "🚀")).toBe(true);

    const books = searchOfflineEmojis("open_book", 12);
    expect(books.some((item) => item.slug.includes("book"))).toBe(true);
  });

  test("4. VaultExplorer Tree/Clusters modes, @vectojs/knowledge-graph model, and 2D-only full-panel VaultGraphView work cleanly", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // Notion customization + virtual group across separate SourceRefs (notes + media).
    const notePath = "$KVERIA_VAULT_PATH/quickstart/notes/quickstart-note.md";
    const mediaPath =
      "$KVERIA_VAULT_PATH/quickstart/media/kvcs-chronicles-ch1.cbz";

    store.getState().updateItemCustomization(notePath, {
      iconKind: "emoji",
      iconValue: "🧠",
      colorToken: "emerald",
    });
    const group = store.getState().createFileGroup({
      name: "Cross-Source Study",
      colorToken: "teal",
      iconEmoji: "🔬",
    });
    store.getState().toggleFileGroupMembership(group.id, notePath);
    store.getState().toggleFileGroupMembership(group.id, mediaPath);

    // Tree mode renders custom emoji & Notion customize/group triggers, without cramped sidebar graph tab.
    const treeHtml = renderToStaticMarkup(
      createElement(VaultExplorer, {
        locale: "en",
        vaultName: "Quickstart Vault",
        nodes: store.getState().explorerSources,
        searchQuery: "",
        activeNodeId: null,
        viewMode: "tree",
        itemCustomizations: store.getState().itemCustomizations,
        fileGroups: store.getState().fileGroups,
        evidenceCards: store.getState().evidenceCards,
        onSearchChange: () => undefined,
        onToggleFolder: () => undefined,
        onSelectNode: () => undefined,
        onLocateMissingSource: () => undefined,
        onIngestFiles: () => undefined,
        onUpdateItemCustomization: () => undefined,
        onToggleGroupMembership: () => undefined,
      }),
    );
    expect(treeHtml).toContain("🧠");
    expect(treeHtml).toContain('data-kveria-tint="emerald"');
    expect(treeHtml).toContain('data-testid="kveria-explorer-mode-tree"');
    expect(treeHtml).toContain('data-testid="kveria-explorer-mode-clusters"');
    expect(treeHtml).not.toContain('data-testid="kveria-explorer-mode-graph"');
    expect(treeHtml).toContain('data-testid="kveria-explorer-vault-switcher"');

    // Clusters mode renders virtual group aggregating notes + media.
    const clustersHtml = renderToStaticMarkup(
      createElement(VaultExplorer, {
        locale: "en",
        vaultName: "Quickstart Vault",
        nodes: store.getState().explorerSources,
        searchQuery: "",
        activeNodeId: null,
        viewMode: "clusters",
        itemCustomizations: store.getState().itemCustomizations,
        fileGroups: store.getState().fileGroups,
        evidenceCards: store.getState().evidenceCards,
        onSearchChange: () => undefined,
        onToggleFolder: () => undefined,
        onSelectNode: () => undefined,
        onLocateMissingSource: () => undefined,
        onIngestFiles: () => undefined,
        onCreateFileGroup: () => undefined,
        onToggleGroupMembership: () => undefined,
      }),
    );
    expect(clustersHtml).toContain(
      'data-testid="kveria-explorer-clusters-panel"',
    );
    expect(clustersHtml).toContain("Cross-Source Study");
    expect(clustersHtml).toContain("quickstart-note.md");
    expect(clustersHtml).toContain("kvcs-chronicles-ch1.cbz");

    // @vectojs/knowledge-graph/model builds entities and facts cleanly.
    const built = buildVaultKnowledgeGraphData({
      locale: "en",
      nodes: store.getState().explorerSources,
      fileGroups: store.getState().fileGroups,
      evidenceCards: store.getState().evidenceCards,
      activeNotePath: notePath,
      activeDocumentText: "# Title\n\nTagged #kvcs and #grounding.",
    });
    const source = new MemoryDataSource(built.graphData);
    const model = new KnowledgeGraphModel({ source, lang: "en" });
    await model.bootstrap(
      built.graphData.entities.map((e) => e.id),
      true,
    );
    expect(model.entityCount).toBeGreaterThanOrEqual(5);
    expect(model.factCount).toBeGreaterThanOrEqual(4);
    // Zero fake OS folder or cluster nodes in the graph; folders & FileGroups live solely in clusters.
    expect(model.listEntities().some((e) => e.type === "Folder")).toBe(false);
    expect(model.listEntities().some((e) => e.type === "Cluster")).toBe(false);
    expect(
      built.clusters.some(
        (c) =>
          c.kind === "file_group" && c.label.includes("Cross-Source Study"),
      ),
    ).toBe(true);
    expect(model.listEntities().some((e) => e.type === "Tag")).toBe(true);
    expect(model.listEntities().some((e) => e.type === "Evidence")).toBe(true);
    model.dispose();

    const layout = computeDeterministic2dGraphLayout({
      entities: built.graphData.entities,
      facts: built.graphData.facts,
      locale: "en",
      width: 760,
      height: 480,
      explorerNodeIdByEntityId: built.explorerNodeIdByEntityId,
      evidenceCardIdByEntityId: built.evidenceCardIdByEntityId,
      pathByEntityId: built.pathByEntityId,
      itemCustomizations: store.getState().itemCustomizations,
      fileGroups: store.getState().fileGroups,
      clusters: built.clusters,
      nodeMetaByEntityId: built.nodeMetaByEntityId,
      edgeMetaByFactIndex: built.edgeMetaByFactIndex,
    });
    expect(layout.positionedNodes.length).toBe(built.graphData.entities.length);
    expect(layout.positionedEdges.length).toBeGreaterThan(0);
    expect(layout.positionedClusters.length).toBeGreaterThan(0);

    // 2D-only full-panel VaultGraphView renders interactive SVG nodes + cluster hulls without folder nodes or 3D toggle.
    const graphHtml = renderToStaticMarkup(
      createElement(VaultGraphView, {
        locale: "en",
        nodes: store.getState().explorerSources,
        fileGroups: store.getState().fileGroups,
        itemCustomizations: store.getState().itemCustomizations,
        evidenceCards: store.getState().evidenceCards,
        activeNotePath: notePath,
        activeDocumentText: "# Title\n\nTagged #kvcs.",
        activeNodeId: "note-quickstart-guide",
        onSelectNode: () => undefined,
      }),
    );
    expect(graphHtml).toContain('data-testid="kveria-vault-graph-svg"');
    expect(graphHtml).toContain('data-testid="kveria-graph-zoom-in"');
    expect(graphHtml).toContain('data-testid="kveria-graph-fit"');
    expect(graphHtml).toContain("Cross-Source Study");
    expect(graphHtml).not.toContain('data-testid="kveria-graph-mode-3d"');
    expect(graphHtml).not.toContain(
      'data-testid="kveria-graph-node-item:src-folder-notes"',
    );
    expect(graphHtml).not.toContain(
      'data-testid="kveria-vault-graph-node-list"',
    );
  });

  test("4b. VaultGraphView renders L0+L1 projection, honest TMS edges (VALID solid, NEEDS_REVIEW dashed, INVALIDATED hidden), LOD tiers, and store bridge", async () => {
    expect(computeLabelLodTier(0.45)).toBe("low");
    expect(computeLabelLodTier(0.85)).toBe("medium");
    expect(computeLabelLodTier(1.4)).toBe("high");

    const sampleProjection: GraphProjectionSnapshot = {
      nodes: [
        {
          id: "doc:d1",
          layer: "L0",
          kind: "document",
          label: "alpha.md",
          entityType: null,
          docId: "d1",
          canonicalPath: "notes/alpha.md",
          mediaKind: "text",
          docStatus: "active",
          scopeId: "scope:main",
          clusterId: "folder:notes",
          clusterIds: ["folder:notes"],
          commitId: null,
          revealOrdinal: null,
          degree: 1,
          hopDistance: null,
          metadata: { sourceRefId: "primary-notes" },
        },
        {
          id: "doc:d2",
          layer: "L0",
          kind: "document",
          label: "beta.md",
          entityType: null,
          docId: "d2",
          canonicalPath: "notes/beta.md",
          mediaKind: "text",
          docStatus: "active",
          scopeId: "scope:main",
          clusterId: "folder:notes",
          clusterIds: ["folder:notes"],
          commitId: null,
          revealOrdinal: null,
          degree: 1,
          hopDistance: null,
          metadata: { sourceRefId: "primary-notes" },
        },
        {
          id: "ent:a",
          layer: "L1",
          kind: "entity",
          label: "Apollo",
          entityType: "system",
          docId: "d1",
          canonicalPath: "notes/alpha.md",
          mediaKind: null,
          docStatus: null,
          scopeId: "scope:main",
          clusterId: null,
          clusterIds: [],
          commitId: "c:1",
          revealOrdinal: 1,
          degree: 2,
          hopDistance: null,
          metadata: {},
        },
        {
          id: "ent:b",
          layer: "L1",
          kind: "entity",
          label: "KVCS",
          entityType: "ledger",
          docId: "d2",
          canonicalPath: "notes/beta.md",
          mediaKind: null,
          docStatus: null,
          scopeId: "scope:main",
          clusterId: null,
          clusterIds: [],
          commitId: "c:1",
          revealOrdinal: 1,
          degree: 2,
          hopDistance: null,
          metadata: {},
        },
      ],
      edges: [
        {
          id: "l0:doc_link:d1->d2",
          layer: "L0",
          kind: "doc_link",
          sourceId: "doc:d1",
          targetId: "doc:d2",
          predicate: "links_to",
          tmsStatus: "VALID",
          epistemicStatus: null,
          scopeId: "scope:main",
          commitId: null,
          revealOrdinal: null,
          docId: "d1",
          evidence: null,
          metadata: {},
        },
        {
          id: "l1:assertion:a1",
          layer: "L1",
          kind: "assertion",
          sourceId: "ent:a",
          targetId: "ent:b",
          predicate: "uses",
          tmsStatus: "VALID",
          epistemicStatus: "OBSERVED",
          scopeId: "scope:main",
          commitId: "c:1",
          revealOrdinal: 1,
          docId: "d1",
          evidence: {
            docId: "d1",
            blockId: "b1",
            charStart: 0,
            charEnd: 12,
            quote: "Apollo uses",
            quoteSha256: "a".repeat(64),
          },
          metadata: {},
        },
        {
          id: "l1:assertion:a2",
          layer: "L1",
          kind: "assertion",
          sourceId: "ent:b",
          targetId: "ent:a",
          predicate: "soft_ref",
          tmsStatus: "NEEDS_REVIEW",
          epistemicStatus: "NEEDS_REVIEW",
          scopeId: "scope:main",
          commitId: "c:1",
          revealOrdinal: 1,
          docId: "d1",
          evidence: null,
          metadata: {},
        },
        {
          id: "l1:assertion:a3",
          layer: "L1",
          kind: "assertion",
          sourceId: "ent:a",
          targetId: "ent:b",
          predicate: "retracted_claim",
          tmsStatus: "INVALIDATED",
          epistemicStatus: "RETRACTED",
          scopeId: "scope:main",
          commitId: "c:2",
          revealOrdinal: 2,
          docId: "d1",
          evidence: null,
          metadata: {},
        },
      ],
      clusters: [
        {
          clusterId: "folder:notes",
          kind: "folder",
          label: "notes",
          colorToken: null,
          memberNodeIds: ["doc:d1", "doc:d2"],
        },
      ],
      counts: {
        totalNodes: 4,
        totalEdges: 4,
        returnedNodes: 4,
        returnedEdges: 3,
        l0DocumentNodes: 2,
        l0LinkEdges: 1,
        l1EntityNodes: 2,
        l1AssertionEdges: 2,
        validAssertions: 1,
        needsReviewAssertions: 1,
        invalidatedAssertions: 0,
        hiddenInvalidatedCount: 1,
      },
      headCommitSeq: 2,
      headCommitId: "c:2",
      asOfCommitSeq: 2,
      asOfCommitId: "c:2",
      asOfTimestamp: null,
      stateHash: "hash-1",
      truncated: false,
      degraded: false,
      l0Only: false,
      coverage: "L1_COMPLETE",
      fromCache: true,
      cacheStatus: "hit",
      centerNodeId: null,
      hops: null,
    };

    const defaultHtml = renderToStaticMarkup(
      createElement(VaultGraphView, {
        locale: "en",
        nodes: [],
        fileGroups: [],
        itemCustomizations: {},
        evidenceCards: [],
        activeNotePath: null,
        activeDocumentText: "",
        activeNodeId: null,
        projection: sampleProjection,
        onSelectNode: () => undefined,
      }),
    );
    expect(defaultHtml).toContain('data-tms-status="VALID"');
    expect(defaultHtml).toContain('data-tms-status="NEEDS_REVIEW"');
    expect(defaultHtml).not.toContain('data-tms-status="INVALIDATED"');
    expect(defaultHtml).toContain(
      'data-testid="kveria-graph-cluster-folder:notes"',
    );
    expect(defaultHtml).toContain('data-testid="kveria-graph-layer-l0"');
    expect(defaultHtml).toContain('data-testid="kveria-graph-layer-l1"');
    expect(defaultHtml).toContain('data-testid="kveria-graph-scope-global"');
    expect(defaultHtml).toContain('data-testid="kveria-graph-scope-local"');
    expect(defaultHtml).toContain('data-testid="kveria-graph-asof-toggle"');
    expect(defaultHtml).toContain("L1 Complete");

    const auditHtml = renderToStaticMarkup(
      createElement(VaultGraphView, {
        locale: "en",
        nodes: [],
        fileGroups: [],
        itemCustomizations: {},
        evidenceCards: [],
        activeNotePath: null,
        activeDocumentText: "",
        activeNodeId: null,
        projection: sampleProjection,
        graphQuery: { includeInvalidated: true },
        onSelectNode: () => undefined,
      }),
    );
    expect(auditHtml).toContain('data-tms-status="INVALIDATED"');
    expect(auditHtml).toContain('data-invalidated-strikethrough="true"');

    // Store projectVaultGraph + jumpToGraphProvenance bridge integration.
    const recordedRequests: unknown[] = [];
    (globalThis as { window?: unknown }).window = {
      kveria: {
        projectGraph: (req: unknown) => {
          recordedRequests.push(req);
          return Promise.resolve({
            vaultId: "quickstart-vault",
            layerMode: "l0_l1",
            projection: sampleProjection,
            commits: [
              {
                commitSeq: 1,
                commitId: "c:1",
                revealOrdinal: 1,
                stage: "ingest",
                createdAt: "2026-12-10T00:00:00.000Z",
              },
            ],
          });
        },
      },
    };
    try {
      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
      const projected = await store.getState().projectVaultGraph({
        layerMode: "l0_only",
        includeInvalidated: true,
        asOfCommitSeq: 1,
      });
      expect(projected?.stateHash).toBe("hash-1");
      expect(store.getState().graphCommits).toHaveLength(1);
      expect(recordedRequests[0]).toMatchObject({
        vaultId: "quickstart-vault",
        layerMode: "l0_only",
        includeInvalidated: true,
        asOfCommitSeq: 1,
      });

      store.getState().jumpToGraphProvenance({
        label: "Apollo uses",
        docId: "d1",
        canonicalPath: "notes/quickstart-note.md",
        commitId: "c:1",
        evidence: {
          docId: "d1",
          blockId: "b1",
          charStart: 2,
          charEnd: 12,
          quote: "Quickstart",
          quoteSha256: "b".repeat(64),
        },
      });
      expect(store.getState().activeTabId).toBe("notes");
      expect(store.getState().activeCitationSpan?.charStart).toBe(2);
      expect(store.getState().pendingJumpLocation?.utf8ByteOffset).toBe(2);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  test("5. StreamdownMathView renders @vectojs/tex formulas as CSP-safe data:image/svg+xml <img> and strips scripts", () => {
    const texResult = renderTexToSvgDataUrl("E = mc^2", {
      displayMode: false,
      color: "#1e293b",
    });
    expect(texResult.ok).toBe(true);
    if (texResult.ok) {
      expect(
        texResult.dataUrl.startsWith("data:image/svg+xml;charset=utf-8,"),
      ).toBe(true);
      expect(decodeURIComponent(texResult.dataUrl)).toContain("<svg");
    }

    const md = [
      "# Math Grounding",
      "",
      "Inline Euler formula $e^{i\\pi} + 1 = 0$ and currency $5 stays plain.",
      "",
      "$$",
      "\\frac{a^2 + b^2}{c^2} = 1",
      "$$",
      "",
      "```math",
      "\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}",
      "```",
      "",
      "<script>alert('xss')</script>",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(StreamdownMathView, {
        markdown: md,
        locale: "en",
        theme: "light",
        noteTitle: "math-note.md",
      }),
    );

    expect(html).toContain('data-testid="kveria-streamdown-reading-view"');
    expect(html).toContain('data-testid="kveria-tex-inline-img"');
    expect(html).toContain('data-testid="kveria-tex-block-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("currency $5 stays plain");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<style");
  });

  test("6. rejects whitespace-padded prototype-pollution keys, mismatched iconKind/iconValue, and keeps group IDs <= 64 chars", () => {
    const paddedProto = JSON.parse(
      '{"itemCustomizations":{" __proto__ ":{"colorToken":"indigo"}}}',
    ) as unknown;
    expect(() => validateProfileUpdateRequest(paddedProto)).toThrow(
      /PROTOTYPE_POLLUTION_REJECTED|Forbidden key/,
    );

    const paddedKeymapProto = JSON.parse(
      '{"keymapOverrides":{" constructor ":"Mod+K"}}',
    ) as unknown;
    expect(() => validateProfileUpdateRequest(paddedKeymapProto)).toThrow(
      /PROTOTYPE_POLLUTION_REJECTED|Forbidden key/,
    );

    expect(() =>
      validateProfileUpdateRequest({
        itemCustomizations: {
          "notes/a.md": { iconValue: "🚀" } as never,
        },
      }),
    ).toThrow(/iconKind is required/);

    const normalized = normalizeProfileConfig(
      JSON.parse(
        '{"schemaVersion":1,"id":"default","locale":"en","theme":"light","vimPreviewEnabled":false,"recentVaultIds":[],"providers":[],"keymapOverrides":{" __proto__ ":"Mod+K","prototype":"Mod+J"},"itemCustomizations":{" __proto__ ":{"colorToken":"rose"},"notes/ok.md":{"colorToken":"teal"}}}',
      ),
    );
    expect(Object.getPrototypeOf(normalized.itemCustomizations)).toBe(
      Object.prototype,
    );
    expect(Object.getPrototypeOf(normalized.keymapOverrides)).toBe(
      Object.prototype,
    );
    expect(normalized.itemCustomizations?.["notes/ok.md"]?.colorToken).toBe(
      "teal",
    );

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store
      .getState()
      .updateItemCustomization(" __proto__ ", { colorToken: "rose" });
    expect(Object.getPrototypeOf(store.getState().itemCustomizations)).toBe(
      Object.prototype,
    );

    const longName = "a".repeat(80);
    const first = store
      .getState()
      .createFileGroup({ name: longName, colorToken: "indigo" });
    const dup = store
      .getState()
      .createFileGroup({ name: longName, colorToken: "teal" });
    expect(first.id.length).toBeLessThanOrEqual(64);
    expect(dup.id.length).toBeLessThanOrEqual(64);
    expect(dup.id).not.toBe(first.id);
  });

  test("7. validates partial asOfTimestamp strings and refreshes graph projection on vault switch & graph tab focus", async () => {
    expect(isValidCompleteAsOfTimestamp("")).toBe(true);
    expect(isValidCompleteAsOfTimestamp("2026-12-10")).toBe(true);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T12:00")).toBe(true);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T12:00:00Z")).toBe(true);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T12:00:00+08:00")).toBe(
      true,
    );

    expect(isValidCompleteAsOfTimestamp("2026-12-1")).toBe(false);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T")).toBe(false);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T12")).toBe(false);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T12:")).toBe(false);
    expect(isValidCompleteAsOfTimestamp("2026-02-30")).toBe(false);

    const projectCalls: string[] = [];
    const makeProjection = (vaultId: string): GraphProjectionSnapshot => ({
      nodes: [
        {
          id: `doc:${vaultId}-1`,
          layer: "L0",
          kind: "document",
          label: `${vaultId}.md`,
          entityType: null,
          docId: `${vaultId}-1`,
          canonicalPath: `notes/${vaultId}.md`,
          mediaKind: "text",
          docStatus: "active",
          scopeId: "scope:main",
          clusterId: "folder:notes",
          clusterIds: ["folder:notes"],
          commitId: null,
          revealOrdinal: null,
          degree: 0,
          hopDistance: null,
          metadata: {},
        },
      ],
      edges: [],
      clusters: [],
      counts: {
        totalNodes: 1,
        totalEdges: 0,
        returnedNodes: 1,
        returnedEdges: 0,
        l0DocumentNodes: 1,
        l0LinkEdges: 0,
        l1EntityNodes: 0,
        l1AssertionEdges: 0,
        validAssertions: 0,
        needsReviewAssertions: 0,
        invalidatedAssertions: 0,
        hiddenInvalidatedCount: 0,
      },
      headCommitSeq: 1,
      headCommitId: "c:1",
      asOfCommitSeq: 1,
      asOfCommitId: "c:1",
      asOfTimestamp: null,
      stateHash: `hash-${vaultId}`,
      truncated: false,
      degraded: false,
      l0Only: true,
      coverage: "L0_ONLY",
      fromCache: true,
      cacheStatus: "hit",
      centerNodeId: null,
      hops: null,
    });

    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window: unknown }).window = {
        kveria: {
          openVault: ({ vaultIdOrPath }: { vaultIdOrPath: string }) =>
            Promise.resolve({
              manifest: {
                schemaVersion: 1,
                id: vaultIdOrPath,
                name: vaultIdOrPath,
                rootUri: `$KVERIA_VAULT_PATH/${vaultIdOrPath}`,
                sources: [],
                createdAt: "2026-12-10T00:00:00.000Z",
                updatedAt: "2026-12-10T00:00:00.000Z",
              },
              manifestPath: `$KVERIA_CONFIG_PATH/vaults/${vaultIdOrPath}.vault.jsonc`,
            }),
          scanVaultTree: () =>
            Promise.resolve({
              nodes: [],
              conflicts: [],
            }),
          projectGraph: (req?: { vaultId?: string }) => {
            const vid = req?.vaultId ?? "unknown";
            projectCalls.push(vid);
            return Promise.resolve({
              vaultId: vid,
              layerMode: "l0_l1",
              projection: makeProjection(vid),
              commits: [
                {
                  commitSeq: 1,
                  commitId: "c:1",
                  revealOrdinal: 1,
                  stage: "L1",
                  createdAt: "2026-12-10T00:00:00.000Z",
                },
              ],
            });
          },
        },
      };

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
        activeTabId: "notes",
      });

      const opened = await store.getState().openVaultFromDisk("vault-1");
      expect(opened).toBe(true);
      store.getState().setActiveTab("graph");
      await new Promise((r) => setTimeout(r, 10));
      expect(projectCalls).toEqual(["vault-1"]);
      expect(store.getState().graphProjection?.stateHash).toBe("hash-vault-1");
      expect(store.getState().graphCommits.length).toBe(1);

      store.getState().setActiveTab("notes");
      const switched = await store.getState().openVaultFromDisk("vault-2");
      expect(switched).toBe(true);
      expect(store.getState().graphProjection).toBeNull();
      expect(store.getState().graphCommits).toEqual([]);

      // Switching back to the "graph" tab via focusWorkspaceLeafTab triggers projection for vault-2.
      interface LayoutNodeLike {
        readonly type: string;
        readonly id: string;
        readonly tabs?: readonly {
          readonly kind: string;
          readonly key: string;
        }[];
        readonly children?: readonly LayoutNodeLike[];
      }
      const layout = store.getState().workspaceLayout;
      const findGraphLeafAndTab = (
        node: LayoutNodeLike,
      ): { leafId: string; tabKey: string } | null => {
        if (node.type === "leaf" && node.tabs !== undefined) {
          const tab = node.tabs.find((t) => t.kind === "graph");
          return tab !== undefined
            ? { leafId: node.id, tabKey: tab.key }
            : null;
        }
        for (const child of node.children ?? []) {
          const hit = findGraphLeafAndTab(child);
          if (hit !== null) {
            return hit;
          }
        }
        return null;
      };
      const target = findGraphLeafAndTab(layout.root);
      expect(target).not.toBeNull();
      store.getState().focusWorkspaceLeafTab(target!.leafId, target!.tabKey);
      await new Promise((r) => setTimeout(r, 10));
      expect(projectCalls).toEqual(["vault-1", "vault-2"]);
      expect(store.getState().graphProjection?.stateHash).toBe("hash-vault-2");
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
