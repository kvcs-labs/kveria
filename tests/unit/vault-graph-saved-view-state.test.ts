import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY,
  parseCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
} from "@kveria/canvas/core";
import { createQuickstartVaultManifest } from "@kveria/core";
import {
  createWorkbenchStore,
  type KveriaRendererBridge,
} from "@kveria/workbench-state";
import { findLeafByPanelKind } from "@kveria/panel-wm";
import {
  DEFAULT_GRAPH_FILTERS,
  SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY,
  VaultGraphRuntime,
  buildVaultKnowledgeGraphData,
  createSavedGraphViewDocument,
  type GraphEvidenceCard,
  type GraphExplorerNode,
  type GraphProjectionSnapshot,
  type GraphSavedViewVaultContext,
} from "../../packages/vault-graph/src/index.ts";
import type { VaultFileGroup } from "@kveria/core";
import type {
  EvidenceCard,
  VaultExplorerNode,
} from "../../packages/workbench-state/src/types.ts";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

interface MockFile {
  readonly content: string;
  readonly readOnly?: boolean;
  readonly sourceRefId: string;
}

function createMockGraphCanvasBridge(
  files: Map<string, MockFile>,
  callLog: string[] = [],
  includeProjectGraph = true,
): KveriaRendererBridge {
  let createSeq = 0;
  return {
    ...(includeProjectGraph
      ? {
          projectGraph: (request = {}) => {
            callLog.push("projectGraph");
            const projection: GraphProjectionSnapshot = {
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
                  scopeId: null,
                  clusterId: null,
                  clusterIds: [],
                  commitId: null,
                  revealOrdinal: null,
                  degree: 1,
                  hopDistance: null,
                  metadata: { sourceRefId: "primary-notes" },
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
              headCommitId: "c1",
              asOfCommitSeq: request.asOfCommitSeq ?? 1,
              asOfCommitId: "c1",
              asOfTimestamp: null,
              stateHash: "0".repeat(64),
              truncated: false,
              degraded: false,
              l0Only: false,
              coverage: "L0_ONLY",
              fromCache: false,
              cacheStatus: "bypassed",
              centerNodeId: null,
              hops: null,
            };
            return Promise.resolve({
              vaultId: request.vaultId ?? "quickstart-vault",
              layerMode: request.layerMode ?? "l0_l1",
              projection,
              commits: [],
            });
          },
        }
      : {}),
    readCanvas: async (request) => {
      callLog.push(`read:${request.filePath}`);
      const file = files.get(request.filePath);
      if (file === undefined) {
        const error = new Error("Canvas missing") as Error & { code: string };
        error.code = "FILE_NOT_FOUND";
        throw error;
      }
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath: request.filePath,
        content: file.content,
        byteSize: Buffer.byteLength(file.content, "utf8"),
        mtimeMs: 1_700_000_000_000,
        sha256: sha256(file.content),
        readOnly: file.readOnly === true,
        sourceRefId: file.sourceRefId,
      };
    },
    saveCanvas: async (request) => {
      callLog.push(`save:${request.filePath}`);
      const file = files.get(request.filePath);
      if (file?.readOnly === true) {
        const error = new Error("Read-only source") as Error & { code: string };
        error.code = "SOURCE_READ_ONLY";
        throw error;
      }
      if (request.expectedSha256 !== undefined) {
        if (file === undefined) {
          return {
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT",
            reason: "file_missing",
            vaultId: request.vaultId ?? "quickstart-vault",
            filePath: request.filePath,
            currentSha256: null,
            diskExists: false,
            reconciled: false,
          };
        }
        const currentSha = sha256(file.content);
        if (currentSha !== request.expectedSha256) {
          return {
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT",
            reason: "hash_mismatch",
            vaultId: request.vaultId ?? "quickstart-vault",
            filePath: request.filePath,
            currentSha256: currentSha,
            diskExists: true,
            reconciled: false,
          };
        }
      }
      files.set(request.filePath, {
        content: request.content,
        sourceRefId: file?.sourceRefId ?? "primary-notes",
      });
      return {
        ok: true,
        conflict: false,
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath: request.filePath,
        byteSize: Buffer.byteLength(request.content, "utf8"),
        sha256: sha256(request.content),
        reconciled: true,
      };
    },
    createCanvas: async (request) => {
      callLog.push(`create:${request.fileName}`);
      const dir = request.parentDir ?? "/vault";
      const baseName = request.fileName.toLowerCase().endsWith(".kvcanvas")
        ? request.fileName
        : `${request.fileName}.kvcanvas`;
      let finalName = baseName;
      while (
        request.autoRenameOnCollision !== false &&
        files.has(`${dir}/${finalName}`)
      ) {
        createSeq += 1;
        finalName = baseName.replace(/\.kvcanvas$/i, ` ${createSeq}.kvcanvas`);
      }
      const filePath = `${dir}/${finalName}`;
      const content = request.content ?? "";
      const parsed = parseCanvasDocument(content);
      if (!parsed.valid || parsed.document === null) {
        throw new Error(`Invalid canvas content: ${parsed.errors[0]}`);
      }
      files.set(filePath, {
        content,
        sourceRefId: request.sourceRefId ?? "primary-notes",
      });
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath,
        sourceRefId: request.sourceRefId ?? "primary-notes",
        relativePath: finalName,
      };
    },
  };
}

interface VaultFixture {
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly activeNotePath: string;
  readonly activeDocumentText: string;
  readonly activeExplorerNodeId: string;
}

function makeVaultFixture(
  options: {
    readonly removeBeta?: boolean;
    readonly removeEvidence?: boolean;
  } = {},
): VaultFixture {
  const children: VaultExplorerNode[] = [
    {
      id: "note-alpha",
      parentId: "folder-notes",
      name: "alpha.md",
      path: "/vault/notes/alpha.md",
      kind: "note",
      status: "synced",
      sourceRefId: "primary-notes",
      documentText: "Links to [[beta]] and #kvcs.",
    },
  ];
  if (options.removeBeta !== true) {
    children.push({
      id: "note-beta",
      parentId: "folder-notes",
      name: "beta.md",
      path: "/vault/notes/beta.md",
      kind: "note",
      status: "synced",
      sourceRefId: "primary-notes",
      documentText: "Plain note.",
    });
  }
  const explorerSources: VaultExplorerNode[] = [
    {
      id: "folder-notes",
      parentId: null,
      name: "Notes",
      path: "/vault/notes",
      kind: "folder",
      status: "synced",
      sourceRefId: "primary-notes",
      expanded: true,
      children,
    },
  ];
  const evidenceCards: EvidenceCard[] =
    options.removeEvidence === true
      ? []
      : [
          {
            id: "ev-alpha",
            title: "Alpha evidence",
            targetKind: "note",
            status: "grounded",
            sourceId: "note-alpha",
            sourcePath: "/vault/notes/alpha.md",
            quote: "Links to beta",
            quoteSha256: "a".repeat(64),
            k5Span: {
              docId: "primary-notes",
              blockId: "b1",
              charStart: 0,
              charEnd: 12,
              quote: "Links to beta",
              quoteSha256: "a".repeat(64),
            },
          },
        ];
  const fileGroups: VaultFileGroup[] = [
    {
      id: "study",
      name: "Study Group",
      colorToken: "teal",
      memberPaths: ["/vault/notes/alpha.md", "/vault/notes/beta.md"],
    },
  ];
  return {
    explorerSources,
    evidenceCards,
    fileGroups,
    activeNotePath: "/vault/notes/alpha.md",
    activeDocumentText: "Links to [[beta]] and #kvcs.",
    activeExplorerNodeId: "note-alpha",
  };
}

function makeStore(
  files: Map<string, MockFile>,
  fixture: VaultFixture,
  callLog: string[] = [],
  includeProjectGraph = true,
) {
  const bridge = createMockGraphCanvasBridge(
    files,
    callLog,
    includeProjectGraph,
  );
  const store = createWorkbenchStore(
    { isFirstLaunch: false, locale: "en" },
    { getBridge: () => bridge },
  );
  store.setState({
    activeVault: createQuickstartVaultManifest("Quickstart Vault", "/vault"),
    hydrated: true,
    explorerSources: fixture.explorerSources,
    evidenceCards: fixture.evidenceCards,
    fileGroups: fixture.fileGroups,
    activeNotePath: fixture.activeNotePath,
    activeDocumentText: fixture.activeDocumentText,
    activeExplorerNodeId: fixture.activeExplorerNodeId,
  });
  return { store, bridge };
}

function contextFromFixture(
  fixture: VaultFixture,
  projection: GraphProjectionSnapshot | null = null,
): GraphSavedViewVaultContext {
  return {
    locale: "en",
    explorerNodes:
      fixture.explorerSources as unknown as readonly GraphExplorerNode[],
    fileGroups: fixture.fileGroups,
    itemCustomizations: {},
    evidenceCards: fixture.evidenceCards.map((card): GraphEvidenceCard => ({
      id: card.id,
      title: card.title,
      status: card.status,
      sourceId: card.sourceId,
      sourcePath: card.sourcePath,
      quote: card.quote,
      quoteSha256: card.quoteSha256,
      ...(card.k5Span !== undefined
        ? {
            k5Span: {
              ...(card.k5Span.docId !== undefined
                ? { docId: card.k5Span.docId }
                : {}),
              ...(card.k5Span.blockId !== undefined
                ? { blockId: card.k5Span.blockId }
                : {}),
              ...(card.k5Span.charStart !== undefined
                ? { charStart: card.k5Span.charStart }
                : {}),
              ...(card.k5Span.charEnd !== undefined
                ? { charEnd: card.k5Span.charEnd }
                : {}),
            },
          }
        : {}),
    })),
    activeNotePath: fixture.activeNotePath,
    activeDocumentText: fixture.activeDocumentText,
    activeNodeId: fixture.activeExplorerNodeId,
    projection,
  };
}

function buildSavedDoc(
  mode: "snapshot" | "linked",
  title: string,
  fixture: VaultFixture,
): CanvasDocument {
  const context = contextFromFixture(fixture);
  const runtime = new VaultGraphRuntime({
    built: buildVaultKnowledgeGraphData({
      locale: context.locale,
      nodes: context.explorerNodes,
      fileGroups: context.fileGroups,
      evidenceCards: context.evidenceCards,
      activeNotePath: context.activeNotePath,
      activeDocumentText: context.activeDocumentText,
      projection: null,
    }),
    locale: context.locale,
    itemCustomizations: {},
    fileGroups: context.fileGroups,
    activeNodeId: context.activeNodeId,
    activeNotePath: context.activeNotePath,
    projection: null,
    filters: DEFAULT_GRAPH_FILTERS,
  });
  const projection = runtime.getProjection();
  const result = createSavedGraphViewDocument({
    mode,
    title,
    context,
    capture: {
      nodes: projection.nodes,
      edges: projection.edges,
      clusters: projection.clusters,
    },
    filters: runtime.getFilters(),
    layoutSeed: runtime.getLayoutSeed(),
    nowIso: "2026-12-19T00:00:00.000Z",
  });
  runtime.dispose();
  return result.document;
}

describe("Saved Vault Graph view workbench persistence", () => {
  test("live Vault Graph projection never writes .kvcanvas files automatically", async () => {
    const files = new Map<string, MockFile>();
    const callLog: string[] = [];
    const fixture = makeVaultFixture();
    const { store } = makeStore(files, fixture, callLog);
    const projected = await store.getState().projectVaultGraph();
    expect(projected).not.toBeNull();
    expect(store.getState().graphProjection).not.toBeNull();
    store.getState().openGraphPanel();
    expect(
      callLog.filter(
        (entry) =>
          entry.startsWith("create:") ||
          entry.startsWith("save:") ||
          entry.startsWith("read:"),
      ),
    ).toEqual([]);
    expect(files.size).toBe(0);
    expect(store.getState().canvasDocumentsByPath).toEqual({});
  });

  test("saves snapshot/linked views, preserves linked metadata, refreshes live, survives restart, and is conflict-safe", async () => {
    const files = new Map<string, MockFile>();
    const callLog: string[] = [];
    const fixture = makeVaultFixture();
    const { store } = makeStore(files, fixture, callLog, false);

    const snapshotDoc = buildSavedDoc("snapshot", "Snapshot View", fixture);
    const snapshotSave = await store.getState().saveGraphViewAsCanvas({
      mode: "snapshot",
      fileName: "Snapshot View",
      title: "Snapshot View",
      document: snapshotDoc,
    });
    expect(snapshotSave.ok).toBe(true);
    expect(snapshotSave.renamed).toBe(false);
    const snapshotPath = snapshotSave.filePath!;
    expect(snapshotPath).toBe("/vault/Snapshot View.kvcanvas");
    expect(files.has(snapshotPath)).toBe(true);
    const diskSnapshot = parseCanvasDocument(files.get(snapshotPath)!.content);
    expect(diskSnapshot.valid).toBe(true);
    const snapshotMeta = diskSnapshot.document?.extensions?.[
      CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
    ] as Record<string, unknown>;
    expect(snapshotMeta.mode).toBe("snapshot");
    expect(
      findLeafByPanelKind(store.getState().workspaceLayout.root, "canvas"),
    ).not.toBeNull();

    const linkedDoc = buildSavedDoc("linked", "Linked View", fixture);
    const linkedSave = await store.getState().saveGraphViewAsCanvas({
      mode: "linked",
      fileName: "Linked View",
      title: "Linked View",
      document: linkedDoc,
    });
    expect(linkedSave.ok).toBe(true);
    const linkedPath = linkedSave.filePath!;
    expect(linkedPath).toBe("/vault/Linked View.kvcanvas");
    const savedLinkedEntry =
      store.getState().canvasDocumentsByPath[linkedPath]!;
    const savedMetadataRaw = savedLinkedEntry.document.extensions?.[
      CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
    ] as Record<string, unknown>;
    const savedReferences = JSON.stringify(savedMetadataRaw.references);
    const savedLayout = JSON.stringify(savedMetadataRaw.layout);
    expect(savedDiskBytes(files, linkedPath)).toContain('"mode": "linked"');

    // Name collision auto-renames without overwriting.
    const collisionSave = await store.getState().saveGraphViewAsCanvas({
      mode: "snapshot",
      fileName: "Snapshot View.kvcanvas",
      title: "Snapshot View Copy",
      document: snapshotDoc,
    });
    expect(collisionSave.ok).toBe(true);
    expect(collisionSave.renamed).toBe(true);
    expect(collisionSave.filePath).not.toBe(snapshotPath);

    // Vault changes after saving: linked view refreshes live with missing/stale
    // indicators while preserving saved metadata; snapshot stays unchanged.
    const changedFixture = makeVaultFixture({
      removeBeta: true,
      removeEvidence: true,
    });
    store.setState({
      explorerSources: changedFixture.explorerSources,
      evidenceCards: changedFixture.evidenceCards,
      fileGroups: changedFixture.fileGroups,
    });
    const linkedDiskBeforeRefresh = files.get(linkedPath)!.content;
    const refreshed = await store.getState().refreshSavedGraphView(linkedPath);
    expect(refreshed).toBe(true);
    const refreshedEntry = store.getState().canvasDocumentsByPath[linkedPath]!;
    expect(refreshedEntry.dirty).toBe(false);
    const refreshedMeta = refreshedEntry.document.extensions?.[
      CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
    ] as Record<string, unknown>;
    expect(JSON.stringify(refreshedMeta.references)).toBe(savedReferences);
    expect(JSON.stringify(refreshedMeta.layout)).toBe(savedLayout);
    expect(
      refreshedEntry.document.nodes.some(
        (node) =>
          node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] !==
            undefined &&
          (
            node.extensions[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
              string,
              unknown
            >
          ).entityId === "item:note-beta" &&
          node.data.graphStatus === "missing",
      ),
    ).toBe(true);
    // Refresh materializes in memory and never auto-writes the .kvcanvas file.
    expect(files.get(linkedPath)!.content).toBe(linkedDiskBeforeRefresh);

    // Restart: new store opens both saved views from disk. Linked materializes
    // from the changed Vault; snapshot remains the saved independent copy.
    const restarted = makeStore(files, changedFixture, [], false);
    const openedLinked = await restarted.store
      .getState()
      .openCanvasFile(linkedPath);
    expect(openedLinked).toBe(true);
    const reopenedLinked =
      restarted.store.getState().canvasDocumentsByPath[linkedPath]!;
    expect(
      reopenedLinked.document.nodes.some(
        (node) => node.data.graphStatus === "missing",
      ),
    ).toBe(true);
    const reopenedLinkedMeta = reopenedLinked.document.extensions?.[
      CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
    ] as Record<string, unknown>;
    expect(JSON.stringify(reopenedLinkedMeta.references)).toBe(savedReferences);

    const openedSnapshot = await restarted.store
      .getState()
      .openCanvasFile(snapshotPath);
    expect(openedSnapshot).toBe(true);
    const reopenedSnapshot =
      restarted.store.getState().canvasDocumentsByPath[snapshotPath]!;
    expect(
      reopenedSnapshot.document.nodes.some(
        (node) =>
          (
            node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
              string,
              unknown
            >
          )?.entityId === "item:note-beta" &&
          node.data.graphStatus === undefined,
      ),
    ).toBe(true);

    // Conflict-safe save on the linked document preserves saved metadata.
    const localMoved = validateCanvasDocument({
      ...refreshedEntry.document,
      nodes: refreshedEntry.document.nodes.map((node) =>
        node.type === "vault-note" && node.data.title === "alpha.md"
          ? { ...node, position: { x: 555, y: 666 } }
          : node,
      ),
    }).document!;
    store.getState().setCanvasDocument(linkedPath, localMoved);
    const externalDoc = buildSavedDoc("linked", "External Edit", fixture);
    files.set(linkedPath, {
      content: serializeCanvasDocument(externalDoc),
      sourceRefId: "primary-notes",
    });
    const conflicted = await store
      .getState()
      .saveCanvasFile(linkedPath, localMoved);
    expect(conflicted).toBe(false);
    const conflictEntry = store.getState().canvasDocumentsByPath[linkedPath]!;
    expect(conflictEntry.conflict?.source).toBe("save-conflict");
    expect(
      conflictEntry.document.extensions?.[
        CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
      ],
    ).toBeDefined();
    const overwritten = await store
      .getState()
      .resolveCanvasConflictOverwriteDisk(linkedPath);
    expect(overwritten).toBe(true);
    const overwrittenDoc = parseCanvasDocument(files.get(linkedPath)!.content);
    expect(overwrittenDoc.valid).toBe(true);
    expect(
      (
        overwrittenDoc.document?.extensions?.[
          CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
        ] as Record<string, unknown>
      ).mode,
    ).toBe("linked");
    expect(
      overwrittenDoc.document?.nodes.some(
        (node) => node.position.x === 555 && node.position.y === 666,
      ),
    ).toBe(true);
  });
});

function savedDiskBytes(files: Map<string, MockFile>, path: string): string {
  return files.get(path)?.content ?? "";
}
