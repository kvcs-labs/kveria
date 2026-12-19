import type { LocaleId } from "@kveria/core";
import { DEMO_READER_ANCHORS } from "@kveria/reader";
import type { EbookParseErrorCode } from "@kveria/reader";
import { TERMINAL_I18N_DICTIONARY } from "@kveria/terminal";
import type { TerminalTranslationCatalog } from "@kveria/terminal";
import {
  countGroundedEvidenceCards,
  createDemoEvidenceCards,
  createDemoExplorerSources,
} from "./demo-data.ts";
import { inferExplorerKindFromName } from "./file-kind.ts";
import { WORKBENCH_I18N_DICTIONARY, getWorkbenchTranslations } from "./i18n.ts";
import type { WorkbenchTranslationCatalog } from "./i18n.ts";
import type { WorkbenchState } from "../store-types.ts";
import type {
  ActivePluginContributionsUi,
  BridgePluginListItem,
  DroppedFileEntry,
  EvidenceCard,
  InstalledPluginEntry,
  KveriaBridge,
  PluginFaultStatus,
  VaultExplorerNode,
} from "../types.ts";

/**
 * Builds explorer-tree, plugin-entry mapping, and localized banner helper
 * closures shared by portable workbench state slices.
 *
 * @param getBridge Resolver for the optional host renderer bridge.
 * @returns Explorer-tree and banner helper collection.
 */
export function createVaultTreeHelpers(
  getBridge: () => KveriaBridge | undefined,
) {
  const EMPTY_ACTIVE_PLUGIN_CONTRIBUTIONS: ActivePluginContributionsUi = {
    llmProviders: [],
    fileViewers: [],
    ingestors: [],
    tools: [],
    graphDefaults: [],
    canvasNodes: [],
    motionNodes: [],
    themes: [],
  };

  async function refreshActivePluginContributions(
    setState: (partial: Partial<WorkbenchState>) => void,
    vaultId?: string,
  ): Promise<void> {
    const bridge = getBridge();
    if (bridge?.getActivePluginContributions === undefined) {
      return;
    }
    try {
      const contribRes = await bridge.getActivePluginContributions(
        vaultId !== undefined ? { vaultId } : undefined,
      );
      setState({
        activePluginContributions: contribRes.catalog,
        pluginViewerHints: contribRes.viewerHints,
      });
    } catch {
      // Best-effort refresh after lifecycle mutation.
    }
  }

  function mapBridgePluginToEntry(
    item: BridgePluginListItem,
  ): InstalledPluginEntry {
    const faultStatus: PluginFaultStatus =
      item.status === "error" || item.status === "escalation_paused"
        ? "degraded"
        : item.status === "active"
          ? "healthy"
          : "disabled";
    return {
      id: item.pluginId,
      name: item.name,
      version: item.version,
      runtime: item.runtime,
      license: item.license,
      sha256: item.bundleSha256 || item.manifestSha256,
      capabilities: item.requestedCapabilities,
      faultStatus,
      enabled: item.enabled,
      activationStatus: item.status,
      consentSummary: item.consentSummary,
      ...(item.capabilityDiff !== undefined
        ? { capabilityDiff: item.capabilityDiff }
        : {}),
      grantedCapabilities: item.grantedCapabilities,
      ...(item.networkAllow !== undefined
        ? { networkAllow: item.networkAllow }
        : {}),
      ...(item.vaultEnabled !== undefined
        ? { vaultEnabled: item.vaultEnabled }
        : {}),
      ...(item.error !== undefined ? { error: item.error } : {}),
    };
  }

  function upsertPluginEntry(
    plugins: readonly InstalledPluginEntry[],
    nextEntry: InstalledPluginEntry,
  ): readonly InstalledPluginEntry[] {
    const idx = plugins.findIndex((p) => p.id === nextEntry.id);
    if (idx < 0) {
      return [...plugins, nextEntry];
    }
    return plugins.map((p, i) => (i === idx ? nextEntry : p));
  }

  function toggleFolderInTree(
    nodes: readonly VaultExplorerNode[],
    folderId: string,
  ): readonly VaultExplorerNode[] {
    return nodes.map((node) => {
      const nextChildren =
        node.children !== undefined
          ? toggleFolderInTree(node.children, folderId)
          : undefined;
      if (node.id === folderId && node.kind === "folder") {
        return {
          ...node,
          expanded: !(node.expanded ?? false),
          ...(nextChildren !== undefined ? { children: nextChildren } : {}),
        };
      }
      return nextChildren !== undefined
        ? { ...node, children: nextChildren }
        : node;
    });
  }

  function findNodeInTree(
    nodes: readonly VaultExplorerNode[],
    nodeId: string,
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.id === nodeId) {
        return node;
      }
      if (node.children !== undefined) {
        const childMatch = findNodeInTree(node.children, nodeId);
        if (childMatch !== null) {
          return childMatch;
        }
      }
    }
    return null;
  }

  function findFirstNoteInTree(
    nodes: readonly VaultExplorerNode[],
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.kind === "note") {
        return node;
      }
      if (node.children !== undefined) {
        const match = findFirstNoteInTree(node.children);
        if (match !== null) {
          return match;
        }
      }
    }
    return null;
  }

  function findNodeByPathInTree(
    nodes: readonly VaultExplorerNode[],
    filePath: string,
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.path === filePath) {
        return node;
      }
      if (node.children !== undefined) {
        const match = findNodeByPathInTree(node.children, filePath);
        if (match !== null) {
          return match;
        }
      }
    }
    return null;
  }

  function updateNodeTextInTree(
    nodes: readonly VaultExplorerNode[],
    nodeId: string,
    documentText: string,
  ): readonly VaultExplorerNode[] {
    return nodes.map((node) => {
      const nextChildren =
        node.children !== undefined
          ? updateNodeTextInTree(node.children, nodeId, documentText)
          : undefined;
      if (node.id === nodeId) {
        return {
          ...node,
          documentText,
          ...(nextChildren !== undefined ? { children: nextChildren } : {}),
        };
      }
      return nextChildren !== undefined
        ? { ...node, children: nextChildren }
        : node;
    });
  }

  function markSourcesSynced(
    nodes: readonly VaultExplorerNode[],
    targetNodeId?: string,
    forceBranchSync = false,
  ): readonly VaultExplorerNode[] {
    return nodes.map((node) => {
      const matchesTarget =
        forceBranchSync ||
        targetNodeId === undefined ||
        node.id === targetNodeId;
      const shouldRecover =
        matchesTarget &&
        (node.status === "missing" || node.status === "relocated");
      const nextChildren =
        node.children !== undefined
          ? markSourcesSynced(
              node.children,
              targetNodeId,
              forceBranchSync || node.id === targetNodeId,
            )
          : undefined;
      return {
        ...node,
        status: shouldRecover ? "synced" : node.status,
        ...(shouldRecover ? { previousPath: undefined } : {}),
        ...(node.id === targetNodeId && node.kind === "folder"
          ? { expanded: true }
          : {}),
        ...(nextChildren !== undefined ? { children: nextChildren } : {}),
      };
    });
  }

  function appendIngestedNodesToTree(
    nodes: readonly VaultExplorerNode[],
    vaultRootUri: string,
    files: readonly DroppedFileEntry[],
  ): {
    readonly nextNodes: readonly VaultExplorerNode[];
    readonly lastAddedId: string | null;
  } {
    const cleanRoot = vaultRootUri.replace(/\/+$/, "");
    let nextNodes = [...nodes];
    let lastAddedId: string | null = null;

    for (let idx = 0; idx < files.length; idx += 1) {
      const entry = files[idx];
      if (entry === undefined) {
        continue;
      }
      const cleanName = entry.name.trim();
      if (cleanName.length === 0) {
        continue;
      }
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const safeSlug = slug.length > 0 ? slug : `item-${idx}`;

      if (entry.isDirectory) {
        const folderId = `ingested-folder-${safeSlug}-${nextNodes.length + 1}`;
        const newFolder: VaultExplorerNode = {
          id: folderId,
          parentId: null,
          name: cleanName,
          path: entry.path ?? `${cleanRoot}/${cleanName}`,
          kind: "folder",
          status: "synced",
          sourceRefId: `linked-${safeSlug}`,
          expanded: true,
          children: [],
        };
        nextNodes = [...nextNodes, newFolder];
        lastAddedId = folderId;
        continue;
      }

      const kind = inferExplorerKindFromName(cleanName);
      const targetFolderId =
        kind === "media" ? "src-folder-media" : "src-folder-notes";
      const nodeId = `ingested-${kind}-${safeSlug}-${Date.now().toString(36)}-${idx}`;
      const newNode: VaultExplorerNode = {
        id: nodeId,
        parentId: targetFolderId,
        name: cleanName,
        path:
          entry.path ??
          `${cleanRoot}/${kind === "media" ? "media" : "notes"}/${cleanName}`,
        kind,
        status: "synced",
        sourceRefId: kind === "media" ? "visual-media" : "primary-notes",
        ...(entry.textContent !== undefined
          ? { documentText: entry.textContent }
          : {}),
        ...(kind === "media"
          ? {
              readerPageIndex: 0,
              readerAnchorId: DEMO_READER_ANCHORS[0]?.id,
              docId: "doc:demo:kvcs-chronicles-ch1",
            }
          : {}),
      };
      lastAddedId = nodeId;

      const folderIndex = nextNodes.findIndex((n) => n.id === targetFolderId);
      if (folderIndex >= 0) {
        const folder = nextNodes[folderIndex]!;
        nextNodes[folderIndex] = {
          ...folder,
          expanded: true,
          children: [...(folder.children ?? []), newNode],
        };
      } else {
        nextNodes = [...nextNodes, { ...newNode, parentId: null }];
      }
    }

    return { nextNodes, lastAddedId };
  }

  function createInitialVaultData(
    vaultRootUri: string,
    docText: string,
  ): {
    readonly explorerSources: readonly VaultExplorerNode[];
    readonly evidenceCards: readonly EvidenceCard[];
    readonly groundedCardCount: number;
  } {
    const explorerSources = createDemoExplorerSources(vaultRootUri);
    const evidenceCards = createDemoEvidenceCards(docText, vaultRootUri);
    return {
      explorerSources,
      evidenceCards,
      groundedCardCount: countGroundedEvidenceCards(evidenceCards),
    };
  }

  function resolveVaultRestoreNotice(
    locale: LocaleId,
    failureReason: string | undefined,
  ): string {
    const t = getWorkbenchTranslations(locale);
    switch (failureReason) {
      case "manifest_missing":
        return t.vaultRestoreMissingNotice;
      case "manifest_invalid":
        return t.vaultRestoreInvalidNotice;
      case "manifest_id_mismatch":
        return t.vaultRestoreMismatchNotice;
      case "manifest_unreadable":
      default:
        return t.vaultRestoreUnreadableNotice;
    }
  }

  function translateKnownBanner(
    message: string | null,
    fromLocale: LocaleId,
    toLocale: LocaleId,
  ): string | null {
    if (message === null || fromLocale === toLocale) {
      return message;
    }
    const fromCatalog = WORKBENCH_I18N_DICTIONARY[fromLocale];
    const toCatalog = WORKBENCH_I18N_DICTIONARY[toLocale];
    for (const key of Object.keys(
      fromCatalog,
    ) as (keyof WorkbenchTranslationCatalog)[]) {
      if (fromCatalog[key] === message) {
        return toCatalog[key];
      }
    }
    return message;
  }

  function translateKnownTerminalBanner(
    message: string | null,
    fromLocale: LocaleId,
    toLocale: LocaleId,
  ): string | null {
    if (message === null || fromLocale === toLocale) {
      return message;
    }
    const fromCatalog = TERMINAL_I18N_DICTIONARY[fromLocale];
    const toCatalog = TERMINAL_I18N_DICTIONARY[toLocale];
    for (const key of Object.keys(
      fromCatalog,
    ) as (keyof TerminalTranslationCatalog)[]) {
      if (fromCatalog[key] === message) {
        return toCatalog[key];
      }
    }
    return message;
  }

  function localizeEbookParseError(
    code: EbookParseErrorCode,
    locale: LocaleId,
    fallbackMessage?: string,
  ): string {
    const t = getWorkbenchTranslations(locale);
    switch (code) {
      case "UNSUPPORTED_FORMAT":
        return t.readerEbookUnsupported;
      case "ENCRYPTED_DRM":
        return t.readerEbookEncrypted;
      case "CORRUPT_FILE":
        return t.readerEbookCorrupt;
      case "OVERSIZED_INPUT":
        return t.readerEbookOversized;
      case "LIMIT_EXCEEDED":
        return t.readerEbookLimitExceeded;
      case "EMPTY_BOOK":
        return t.readerEbookEmpty;
      default:
        return fallbackMessage !== undefined &&
          fallbackMessage.trim().length > 0
          ? fallbackMessage
          : t.readerEbookParseFailed;
    }
  }

  return {
    EMPTY_ACTIVE_PLUGIN_CONTRIBUTIONS,
    refreshActivePluginContributions,
    mapBridgePluginToEntry,
    upsertPluginEntry,
    toggleFolderInTree,
    findNodeInTree,
    findFirstNoteInTree,
    findNodeByPathInTree,
    updateNodeTextInTree,
    markSourcesSynced,
    appendIngestedNodesToTree,
    createInitialVaultData,
    resolveVaultRestoreNotice,
    translateKnownBanner,
    translateKnownTerminalBanner,
    localizeEbookParseError,
  };
}
