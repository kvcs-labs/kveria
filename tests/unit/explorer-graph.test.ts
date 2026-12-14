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
import {
  StreamdownMathView,
  renderTexToSvgDataUrl,
} from "../../apps/desktop/src/editor/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  KnowledgeGraphModel,
  MemoryDataSource,
  VaultExplorer,
  VaultGraphView,
  buildVaultKnowledgeGraphData,
  computeDeterministic2dGraphLayout,
  searchOfflineEmojis,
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
    expect(model.listEntities().some((e) => e.type === "Cluster")).toBe(true);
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
    });
    expect(layout.positionedNodes.length).toBe(built.graphData.entities.length);
    expect(layout.positionedEdges.length).toBeGreaterThan(0);

    // 2D-only full-panel VaultGraphView renders interactive SVG nodes without 3D toggle or cramped pills.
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
      'data-testid="kveria-vault-graph-node-list"',
    );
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
});
