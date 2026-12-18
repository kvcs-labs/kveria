import {
  SAFE_ATTACHMENT_EXTENSIONS,
  extractVaultLinks,
  getPosixDirname,
  normalizePosixPath,
  normalizeVisualAnnotationEntry,
  parseKveriaMediaUrl,
  resolvePosixPath,
} from "@kveria/core";
import type {
  FindUnusedVaultAttachmentsResult,
  UnusedVaultAttachmentItem,
  VisualAnnotationEntry,
  VisualAnnotationInput,
} from "@kveria/core";
import { computeUtf8Sha256Hex } from "@kveria/editor";
import { collectLeaves, findLeafById } from "@kveria/panel-wm";
import type { WorkspaceLayoutState } from "@kveria/panel-wm";
import type { NormalizedBbox } from "@kveria/reader";
import type { NoteBufferEntry } from "../store-types.ts";
import type {
  KveriaBridge,
  KveriaRendererBridge,
  VaultExplorerNode,
  WorkbenchHost,
} from "../types.ts";

/**
 * Builds attachment scanning, browser hashing, visual annotation, and profile
 * persistence helper closures shared by portable workbench state slices.
 *
 * @param deps Cross-module tree helper dependencies.
 * @param host Injectable workbench host for optional profile persistence.
 * @returns Attachment and profile helper collection.
 */
export function createAttachmentHelpers(
  deps: {
    readonly findNodeByPathInTree: (
      nodes: readonly VaultExplorerNode[],
      filePath: string,
    ) => VaultExplorerNode | null;
  },
  host: WorkbenchHost,
) {
  const { findNodeByPathInTree } = deps;
  const getBridge = (): KveriaBridge | undefined => host.getBridge?.();
  function persistProfilePatchSafely(
    patch: Parameters<NonNullable<KveriaRendererBridge["updateProfile"]>>[0],
  ): void {
    if (host.persistProfilePatch !== undefined) {
      void Promise.resolve(host.persistProfilePatch(patch)).catch(
        () => undefined,
      );
      return;
    }
    const bridge = getBridge();
    if (bridge?.updateProfile === undefined) {
      return;
    }
    void bridge.updateProfile(patch).catch(() => undefined);
  }

  function uint8ArrayToBase64(bytes: Uint8Array): string {
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i += chunkSize) {
      const slice = bytes.subarray(
        i,
        Math.min(bytes.byteLength, i + chunkSize),
      );
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }

  async function computeBytesSha256HexBrowser(
    bytes: Uint8Array,
  ): Promise<string> {
    if (globalThis.crypto?.subtle !== undefined) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await globalThis.crypto.subtle.digest(
        "SHA-256",
        copy.buffer,
      );
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    let acc = "";
    for (let i = 0; i < Math.min(bytes.byteLength, 256); i += 1) {
      acc += bytes[i]!.toString(16).padStart(2, "0");
    }
    return computeUtf8Sha256Hex(`${bytes.byteLength}:${acc}`);
  }

  function resolveExplorerNodeRelativePath(node: VaultExplorerNode): string {
    const prefix = `node:${node.sourceRefId}:`;
    if (node.id.startsWith(prefix)) {
      return normalizePosixPath(node.id.slice(prefix.length));
    }
    return normalizePosixPath(node.name);
  }

  function scanInMemoryUnusedAttachments(input: {
    readonly vaultId: string;
    readonly explorerSources: readonly VaultExplorerNode[];
    readonly noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>;
    readonly activeNotePath: string | null;
    readonly activeDocumentText: string;
  }): FindUnusedVaultAttachmentsResult {
    const attachments: Array<{
      readonly item: UnusedVaultAttachmentItem;
      readonly key: string;
      readonly basename: string;
    }> = [];
    const noteTexts: Array<{
      readonly sourceRefId: string;
      readonly relativePath: string;
      readonly content: string;
    }> = [];

    const visit = (nodes: readonly VaultExplorerNode[]): void => {
      for (const node of nodes) {
        if (node.kind === "folder") {
          if (node.children !== undefined) {
            visit(node.children);
          }
          continue;
        }
        const relPath = resolveExplorerNodeRelativePath(node);
        const lower = relPath.toLowerCase();
        if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
          const bufferText =
            input.noteBuffersByPath[node.path]?.text ??
            (node.path === input.activeNotePath
              ? input.activeDocumentText
              : undefined) ??
            node.documentText ??
            "";
          noteTexts.push({
            sourceRefId: node.sourceRefId,
            relativePath: relPath,
            content: bufferText,
          });
          continue;
        }
        const dotIdx = lower.lastIndexOf(".");
        const ext = dotIdx === -1 ? "" : lower.slice(dotIdx);
        if (SAFE_ATTACHMENT_EXTENSIONS.has(ext)) {
          const baseName = relPath.includes("/")
            ? relPath.slice(relPath.lastIndexOf("/") + 1)
            : relPath;
          attachments.push({
            item: {
              sourceRefId: node.sourceRefId,
              relativePath: relPath,
              filePath: node.path,
              byteSize: node.documentText?.length ?? 0,
              mediaKind: ext === ".pdf" ? "pdf" : "image",
              sourceAccess: "read-write",
            },
            key: `${node.sourceRefId}\0${relPath}`,
            basename: baseName,
          });
        }
      }
    };
    visit(input.explorerSources);

    if (
      input.activeNotePath !== null &&
      !noteTexts.some(
        (n) =>
          n.relativePath === input.activeNotePath ||
          findNodeByPathInTree(input.explorerSources, input.activeNotePath!) !==
            null,
      )
    ) {
      noteTexts.push({
        sourceRefId: input.explorerSources[0]?.sourceRefId ?? "notes",
        relativePath: normalizePosixPath(input.activeNotePath),
        content: input.activeDocumentText,
      });
    }

    const referencedKeys = new Set<string>();
    const referencedPaths = new Set<string>();
    const referencedBasenames = new Set<string>();

    for (const note of noteTexts) {
      const noteDir = getPosixDirname(note.relativePath);
      const links = extractVaultLinks(note.content, {
        includeKveriaMedia: true,
      });
      for (const link of links) {
        const target = link.rawTarget.trim();
        if (target.toLowerCase().startsWith("kveria-media://")) {
          const parsed = parseKveriaMediaUrl(target);
          if (parsed !== null && parsed.vaultId === input.vaultId) {
            referencedKeys.add(`${parsed.sourceId}\0${parsed.relativePath}`);
          }
          continue;
        }
        if (link.syntax === "markdown") {
          const resolved = target.startsWith("/")
            ? normalizePosixPath(target.slice(1))
            : resolvePosixPath(noteDir, target);
          referencedKeys.add(`${note.sourceRefId}\0${resolved}`);
          referencedPaths.add(resolved);
        } else if (target.startsWith("./") || target.startsWith("../")) {
          const resolved = resolvePosixPath(noteDir, target);
          referencedKeys.add(`${note.sourceRefId}\0${resolved}`);
        } else if (target.includes("/")) {
          const norm = normalizePosixPath(target);
          referencedKeys.add(`${note.sourceRefId}\0${norm}`);
          referencedPaths.add(norm);
        } else {
          referencedBasenames.add(target);
        }
      }
    }

    const unusedAttachments = attachments
      .filter(
        (att) =>
          !referencedKeys.has(att.key) &&
          !referencedPaths.has(att.item.relativePath) &&
          !referencedBasenames.has(att.basename),
      )
      .map((att) => att.item);

    return {
      vaultId: input.vaultId,
      unusedAttachments,
      scannedAttachmentCount: attachments.length,
      scannedNoteCount: noteTexts.length,
      totalReclaimableBytes: unusedAttachments.reduce(
        (sum, item) => sum + item.byteSize,
        0,
      ),
      offlineSourceIds: [],
    };
  }

  function mergeLocalVisualAnnotationEntry(
    existing: VisualAnnotationEntry | undefined,
    input: VisualAnnotationInput,
    nowIso: string,
  ): VisualAnnotationEntry {
    if (existing === undefined) {
      return normalizeVisualAnnotationEntry(input, nowIso);
    }
    const pageSha256 = input.pageSha256 ?? existing.pageSha256;
    const cropSha256 = input.cropSha256 ?? existing.cropSha256;
    const color = input.color ?? existing.color;
    return normalizeVisualAnnotationEntry(
      {
        anchorId: input.anchorId,
        pageOrEntry: input.pageOrEntry,
        normalizedBbox: input.normalizedBbox,
        marginNote: input.marginNote ?? existing.marginNote,
        machineOcrText: input.machineOcrText ?? existing.machineOcrText,
        userCorrectedText:
          input.userCorrectedText ?? existing.userCorrectedText,
        createdAt: existing.createdAt,
        updatedAt: nowIso,
        ...(pageSha256 !== undefined ? { pageSha256 } : {}),
        ...(cropSha256 !== undefined ? { cropSha256 } : {}),
        ...(color !== undefined ? { color } : {}),
      },
      nowIso,
    );
  }

  function visualBboxTupleMatches(
    bbox: NormalizedBbox,
    candidate: VisualAnnotationEntry["normalizedBbox"],
  ): boolean {
    return (
      Math.abs(bbox[0] - candidate.x) <= 1e-6 &&
      Math.abs(bbox[1] - candidate.y) <= 1e-6 &&
      Math.abs(bbox[2] - candidate.width) <= 1e-6 &&
      Math.abs(bbox[3] - candidate.height) <= 1e-6
    );
  }

  function isFocusedActiveReaderTab(layout: WorkspaceLayoutState): boolean {
    const focused =
      findLeafById(layout.root, layout.focusedLeafId) ??
      collectLeaves(layout.root)[0] ??
      null;
    if (focused === null) {
      return false;
    }
    const activeTab = focused.tabs.find(
      (tab) => tab.key === focused.activeTabKey,
    );
    return activeTab?.kind === "reader";
  }

  return {
    persistProfilePatchSafely,
    uint8ArrayToBase64,
    computeBytesSha256HexBrowser,
    resolveExplorerNodeRelativePath,
    scanInMemoryUnusedAttachments,
    mergeLocalVisualAnnotationEntry,
    visualBboxTupleMatches,
    isFocusedActiveReaderTab,
  };
}
