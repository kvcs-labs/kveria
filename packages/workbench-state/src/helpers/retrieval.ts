import type {
  InMemoryGrepDocument,
  LocaleId,
  VaultGrepMatch,
} from "@kveria/core";
import { getTerminalTranslations } from "@kveria/terminal";
import { buildK5SpanFromQuote } from "./demo-data.ts";
import { sanitizeUserErrorMessage } from "./error-sanitizer.ts";
import type { NoteBufferEntry } from "../store-types.ts";
import type { EvidenceCard, VaultExplorerNode } from "../types.ts";

/**
 * Builds in-memory grep, QCCE fallback, PTY error, and ebook helper closures
 * shared by portable workbench state slices.
 *
 * @returns Retrieval and diagnostic helper collection.
 */
export function createRetrievalHelpers() {
  const MAX_PTY_OUTPUT_CHARS = 128_000;

  function mapPtyErrorMessage(rawError: unknown, locale: LocaleId): string {
    const t = getTerminalTranslations(locale);
    const code =
      rawError !== null &&
      typeof rawError === "object" &&
      typeof (rawError as { readonly code?: unknown }).code === "string"
        ? (rawError as { readonly code: string }).code
        : "";
    const message =
      rawError instanceof Error
        ? rawError.message
        : typeof rawError === "string"
          ? rawError
          : "";

    if (
      code === "PTY_APPROVAL_REQUIRED" ||
      message.includes("PTY_APPROVAL_REQUIRED")
    ) {
      return t.errorApprovalRequired;
    }
    if (
      code === "PTY_CAPABILITY_DENIED" ||
      message.includes("PTY_CAPABILITY_DENIED")
    ) {
      return t.errorCapabilityDenied;
    }
    if (code === "PTY_UNAVAILABLE" || message.includes("PTY_UNAVAILABLE")) {
      return t.errorHostUnavailable;
    }
    if (
      code === "PTY_LIMIT_EXCEEDED" ||
      message.includes("PTY_LIMIT_EXCEEDED")
    ) {
      return t.errorLimitExceeded;
    }
    if (
      code === "PTY_SESSION_NOT_FOUND" ||
      message.includes("PTY_SESSION_NOT_FOUND")
    ) {
      return t.errorSessionNotFound;
    }
    return sanitizeUserErrorMessage(rawError, locale);
  }

  function collectInMemoryGrepDocs(
    nodes: readonly VaultExplorerNode[],
    noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>,
    activeNotePath: string | null,
    activeDocumentText: string,
  ): InMemoryGrepDocument[] {
    const docs: InMemoryGrepDocument[] = [];
    const seenPaths = new Set<string>();

    const computeRelativePath = (node: VaultExplorerNode): string => {
      const clean = node.path.replace(/\\/g, "/");
      const marker = `/${node.sourceRefId}/`;
      const markerIdx = clean.indexOf(marker);
      if (markerIdx !== -1) {
        return clean.slice(markerIdx + marker.length);
      }
      const parts = clean.split("/").filter((seg) => seg.length > 0);
      if (parts.length >= 2) {
        return parts.slice(-2).join("/");
      }
      return node.name;
    };

    const visit = (list: readonly VaultExplorerNode[]): void => {
      for (const node of list) {
        if (node.kind === "note") {
          const bufferText = noteBuffersByPath[node.path]?.text;
          const text =
            bufferText ??
            (node.path === activeNotePath
              ? activeDocumentText
              : node.documentText);
          if (text !== undefined && !seenPaths.has(node.path)) {
            seenPaths.add(node.path);
            docs.push({
              sourceRefId: node.sourceRefId,
              docPath: node.path,
              relativePath: computeRelativePath(node),
              text,
            });
          }
        }
        if (node.children !== undefined) {
          visit(node.children);
        }
      }
    };

    visit(nodes);

    if (
      activeNotePath !== null &&
      !seenPaths.has(activeNotePath) &&
      activeDocumentText.length > 0
    ) {
      const clean = activeNotePath.replace(/\\/g, "/");
      const name = clean.split("/").pop() ?? clean;
      docs.push({
        sourceRefId: "active-buffer",
        docPath: activeNotePath,
        relativePath: name,
        text: activeDocumentText,
      });
    }

    return docs;
  }

  function findExplorerNodeForGrepMatch(
    nodes: readonly VaultExplorerNode[],
    match: VaultGrepMatch,
  ): VaultExplorerNode | null {
    const targetNormalized = match.docPath.replace(/\\/g, "/");
    const relSuffix = `/${match.relativePath.replace(/\\/g, "/")}`;

    const search = (
      list: readonly VaultExplorerNode[],
      predicate: (node: VaultExplorerNode) => boolean,
    ): VaultExplorerNode | null => {
      for (const node of list) {
        if (node.kind !== "folder" && predicate(node)) {
          return node;
        }
        if (node.children !== undefined) {
          const child = search(node.children, predicate);
          if (child !== null) {
            return child;
          }
        }
      }
      return null;
    };

    return (
      search(
        nodes,
        (node) => node.path.replace(/\\/g, "/") === targetNormalized,
      ) ??
      search(
        nodes,
        (node) =>
          node.sourceRefId === match.sourceRefId &&
          node.path.replace(/\\/g, "/").endsWith(relSuffix),
      ) ??
      search(nodes, (node) => node.path.replace(/\\/g, "/").endsWith(relSuffix))
    );
  }

  function findExplorerNodeForEvidenceCard(
    nodes: readonly VaultExplorerNode[],
    card: EvidenceCard,
  ): VaultExplorerNode | null {
    const normalizedSourcePath = card.sourcePath.replace(/\\/g, "/");
    const cleanRel = normalizedSourcePath.replace(/^\/+/, "");
    const relSuffix = cleanRel.length > 0 ? `/${cleanRel}` : "";
    const expectedNodeId =
      card.sourceRefId !== undefined && cleanRel.length > 0
        ? `node:${card.sourceRefId}:${cleanRel}`
        : null;

    const search = (
      list: readonly VaultExplorerNode[],
      predicate: (node: VaultExplorerNode) => boolean,
    ): VaultExplorerNode | null => {
      for (const node of list) {
        if (node.kind !== "folder" && predicate(node)) {
          return node;
        }
        if (node.children !== undefined) {
          const child = search(node.children, predicate);
          if (child !== null) {
            return child;
          }
        }
      }
      return null;
    };

    return (
      search(
        nodes,
        (node) => node.path.replace(/\\/g, "/") === normalizedSourcePath,
      ) ??
      search(nodes, (node) => node.id === card.sourceId) ??
      (expectedNodeId !== null
        ? search(nodes, (node) => node.id === expectedNodeId)
        : null) ??
      (card.sourceRefId !== undefined && relSuffix.length > 0
        ? search(
            nodes,
            (node) =>
              node.sourceRefId === card.sourceRefId &&
              node.path.replace(/\\/g, "/").endsWith(relSuffix),
          )
        : null) ??
      (relSuffix.length > 0
        ? search(nodes, (node) =>
            node.path.replace(/\\/g, "/").endsWith(relSuffix),
          )
        : null)
    );
  }

  function buildInMemoryQcceFallbackCards(input: {
    readonly question: string;
    readonly maxCards: number;
    readonly explorerSources: readonly VaultExplorerNode[];
    readonly noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>;
    readonly activeNotePath: string | null;
    readonly activeDocumentText: string;
    readonly existingCards: readonly EvidenceCard[];
  }): readonly EvidenceCard[] {
    const tokens = [
      ...new Set(
        input.question
          .toLowerCase()
          .split(/[\s,.;:!?()[\]{}"'`]+/)
          .map((token) => token.trim())
          .filter((token) => token.length >= 2),
      ),
    ];
    const effectiveTokens =
      tokens.length > 0 ? tokens : [input.question.trim().toLowerCase()];

    const results: EvidenceCard[] = [];
    const seenIds = new Set<string>();

    for (const card of input.existingCards) {
      const haystack =
        `${card.title}\n${card.quote}\n${card.sourcePath}`.toLowerCase();
      if (effectiveTokens.some((tok) => haystack.includes(tok))) {
        results.push(card);
        seenIds.add(card.id);
        if (results.length >= input.maxCards) {
          return results;
        }
      }
    }

    const docs = collectInMemoryGrepDocs(
      input.explorerSources,
      input.noteBuffersByPath,
      input.activeNotePath,
      input.activeDocumentText,
    );
    for (const doc of docs) {
      const lines = doc.text.split(/\r?\n/);
      for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
        const line = lines[lineIdx] ?? "";
        const trimmed = line.trim();
        if (trimmed.length === 0) {
          continue;
        }
        const lower = trimmed.toLowerCase();
        if (!effectiveTokens.some((tok) => lower.includes(tok))) {
          continue;
        }
        const cardId = `l0-${doc.sourceRefId}-${doc.relativePath}-${lineIdx + 1}`;
        if (seenIds.has(cardId)) {
          continue;
        }
        seenIds.add(cardId);
        const span = buildK5SpanFromQuote(doc.text, trimmed, doc.relativePath);
        const docTitle =
          doc.relativePath.split(/[\\/]/).pop() ?? doc.relativePath;
        results.push({
          id: cardId,
          title: docTitle,
          targetKind: "note",
          status: "grounded",
          sourceId: doc.sourceRefId,
          sourcePath: doc.docPath,
          quote: trimmed,
          quoteSha256: span.quoteSha256,
          k5Span: span,
          docTitle,
          origin: "l0-fts5",
        });
        if (results.length >= input.maxCards) {
          return results;
        }
      }
    }

    return results;
  }

  return {
    MAX_PTY_OUTPUT_CHARS,
    mapPtyErrorMessage,
    collectInMemoryGrepDocs,
    findExplorerNodeForGrepMatch,
    findExplorerNodeForEvidenceCard,
    buildInMemoryQcceFallbackCards,
  };
}
