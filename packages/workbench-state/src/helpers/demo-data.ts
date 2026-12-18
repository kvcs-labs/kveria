import {
  computeUtf8Sha256Hex,
  utf16OffsetToUtf8,
  utf8ByteLength,
  type K5CitationSpan,
} from "@kveria/editor";
import { DEMO_READER_ANCHORS } from "@kveria/reader";
import type {
  EvidenceCard,
  InstalledPluginEntry,
  PrivacyCostSettings,
  VaultExplorerNode,
} from "../types.ts";

/** Default starter Markdown buffer displayed in the Knowledge View editor. */
export const DEFAULT_WORKBENCH_DOCUMENT = [
  "# Quickstart Knowledge Note",
  "",
  "Kveria preserves **exact UTF-8 offsets** for *KVCS K-5* `quoteSha256` citations.",
  "",
  "> Evidence-first retrieval grounds every summary in [Kveria](https://kveria.com).",
  "",
  "- [ ] Verify K-5 citation span offsets",
  "- [x] Keep Vim preview opt-in (:vim on)",
].join("\n");

/** Default privacy and cost governance configuration for new sessions. */
export const DEFAULT_PRIVACY_COST_SETTINGS: PrivacyCostSettings = {
  airGapped: false,
  confirmationThresholdUsd: 0.5,
  perTurnCapUsd: 1.5,
  agentRuntime: "built-in",
};

/** Default sandboxed plugin entries showcased in the Settings & Plugins manager. */
export const DEMO_INSTALLED_PLUGINS: readonly InstalledPluginEntry[] = [
  {
    id: "kveria-plugin-cbz-comicinfo",
    name: "CBZ & ComicInfo Reader",
    version: "0.1.0",
    runtime: "wasm",
    license: "MIT",
    sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    capabilities: ["reader.archive", "fs.read.vault"],
    faultStatus: "healthy",
    enabled: true,
  },
  {
    id: "kveria-plugin-ocr-layout",
    name: "Local OCR & Layout Anchor",
    version: "0.2.1",
    runtime: "worker",
    license: "GPL-3.0-or-later",
    sha256: "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
    capabilities: ["ocr.local", "kvcs.anchor.write"],
    faultStatus: "healthy",
    enabled: true,
  },
  {
    id: "kveria-plugin-office-bridge",
    name: "Office & Legacy Archive Bridge",
    version: "0.0.4",
    runtime: "mcp",
    license: "PROPRIETARY",
    sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
    capabilities: ["mcp.stdio", "ingest.office"],
    faultStatus: "degraded",
    enabled: false,
  },
] as const;

/**
 * Builds an exact K-5 citation span record for a substring inside `docText`
 * using real UTF-8 byte offsets and deterministic SHA-256 hashing.
 *
 * @param docText Full UTF-16 document buffer text.
 * @param quote Substring to locate inside `docText`.
 * @param docId Logical document identifier.
 * @returns Populated `K5CitationSpan` when found, or a fallback span if missing.
 */
export function buildK5SpanFromQuote(
  docText: string,
  quote: string,
  docId = "doc-quickstart-note",
): K5CitationSpan {
  const utf16Start = docText.indexOf(quote);
  const safeStart = utf16Start >= 0 ? utf16Start : 0;
  const charStart = utf16OffsetToUtf8(docText, safeStart);
  const charEnd = charStart + utf8ByteLength(quote);
  return {
    charStart,
    charEnd,
    quote,
    quoteSha256: computeUtf8Sha256Hex(quote),
    docId,
    blockId: null,
  };
}

/**
 * Removes trailing forward-slash characters from a vault root URI without
 * backtracking-prone regular expressions.
 *
 * @param rootUri Raw vault root URI or path.
 * @returns Root URI without trailing slashes.
 */
function stripTrailingSlashes(rootUri: string): string {
  let end = rootUri.length;
  while (end > 0 && rootUri.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return rootUri.slice(0, end);
}

/**
 * Creates the initial multi-source Vault Explorer tree referencing only
 * environment-parameterized paths (`$KVERIA_VAULT_PATH/...`).
 *
 * @param vaultRootUri Parameterized root URI for the active Vault.
 * @returns Initial hierarchical `VaultExplorerNode` array.
 */
export function createDemoExplorerSources(
  vaultRootUri = "$KVERIA_VAULT_PATH/quickstart",
): readonly VaultExplorerNode[] {
  const cleanRoot = stripTrailingSlashes(vaultRootUri);
  return [
    {
      id: "src-folder-notes",
      parentId: null,
      name: "Notes",
      path: `${cleanRoot}/notes`,
      kind: "folder",
      status: "synced",
      sourceRefId: "primary-notes",
      expanded: true,
      children: [
        {
          id: "note-quickstart-guide",
          parentId: "src-folder-notes",
          name: "quickstart-note.md",
          path: `${cleanRoot}/notes/quickstart-note.md`,
          kind: "note",
          status: "synced",
          sourceRefId: "primary-notes",
          documentText: DEFAULT_WORKBENCH_DOCUMENT,
        },
        {
          id: "note-k5-offsets",
          parentId: "src-folder-notes",
          name: "k5-offsets-spec.md",
          path: `${cleanRoot}/notes/k5-offsets-spec.md`,
          kind: "note",
          status: "relocated",
          previousPath: "$KVERIA_VAULT_PATH/legacy-notes/k5-offsets-spec.md",
          sourceRefId: "primary-notes",
          documentText: DEFAULT_WORKBENCH_DOCUMENT,
        },
        {
          id: "note-stale-summary",
          parentId: "src-folder-notes",
          name: "stale-summary.md",
          path: `${cleanRoot}/notes/stale-summary.md`,
          kind: "note",
          status: "stale",
          sourceRefId: "primary-notes",
          documentText: DEFAULT_WORKBENCH_DOCUMENT,
        },
      ],
    },
    {
      id: "src-folder-media",
      parentId: null,
      name: "Visual Media",
      path: `${cleanRoot}/media`,
      kind: "folder",
      status: "synced",
      sourceRefId: "visual-media",
      expanded: true,
      children: [
        {
          id: "media-kvcs-chronicles",
          parentId: "src-folder-media",
          name: "kvcs-chronicles-ch1.cbz",
          path: `${cleanRoot}/media/kvcs-chronicles-ch1.cbz`,
          kind: "media",
          status: "synced",
          sourceRefId: "visual-media",
          readerPageIndex: 0,
          readerAnchorId: DEMO_READER_ANCHORS[0]?.id,
          docId: "doc:demo:kvcs-chronicles-ch1",
        },
        {
          id: "media-demo-ebook",
          parentId: "src-folder-media",
          name: "demo-novel.epub",
          path: `${cleanRoot}/media/demo-novel.epub`,
          kind: "media",
          status: "synced",
          sourceRefId: "visual-media",
          docId: "doc:demo:ebook",
        },
      ],
    },
    {
      id: "src-folder-external",
      parentId: null,
      name: "External Research",
      path: "$KVERIA_VAULT_PATH/external-research",
      previousPath: "$KVERIA_VAULT_PATH/old-research-archive",
      kind: "folder",
      status: "missing",
      sourceRefId: "external-research",
      expanded: false,
      children: [
        {
          id: "note-external-brief",
          parentId: "src-folder-external",
          name: "tms-architecture-brief.md",
          path: "$KVERIA_VAULT_PATH/external-research/tms-architecture-brief.md",
          kind: "note",
          status: "missing",
          sourceRefId: "external-research",
          documentText: DEFAULT_WORKBENCH_DOCUMENT,
        },
      ],
    },
  ];
}

/**
 * Generates initial grounded, visual, relocated, and stale `EvidenceCard` entries
 * whose K-5 note spans use real UTF-8 byte offsets and SHA-256 digests against
 * `docText`.
 *
 * @param docText Active document buffer text (`DEFAULT_WORKBENCH_DOCUMENT` by default).
 * @param vaultRootUri Parameterized root URI for the active Vault.
 * @returns Initial list of `EvidenceCard` items.
 */
export function createDemoEvidenceCards(
  docText = DEFAULT_WORKBENCH_DOCUMENT,
  vaultRootUri = "$KVERIA_VAULT_PATH/quickstart",
): readonly EvidenceCard[] {
  const cleanRoot = stripTrailingSlashes(vaultRootUri);
  const groundedQuote = "exact UTF-8 offsets";
  const groundedSpan = buildK5SpanFromQuote(
    docText,
    groundedQuote,
    "doc-quickstart-note",
  );

  const relocatedQuote = "Verify K-5 citation span offsets";
  const relocatedSpan = buildK5SpanFromQuote(
    docText,
    relocatedQuote,
    "doc-k5-offsets",
  );

  const staleQuote = "Evidence-first retrieval grounds every summary";
  const staleBaseSpan = buildK5SpanFromQuote(
    docText,
    staleQuote,
    "doc-stale-summary",
  );
  const staleSpan: K5CitationSpan = {
    ...staleBaseSpan,
    quoteSha256: "0".repeat(64),
  };

  const primaryVisualAnchor = DEMO_READER_ANCHORS[0];
  const visualTranscript =
    primaryVisualAnchor?.transcriptExcerpt ??
    "Kveria L0 Reader keeps CBZ & PDF local.";

  return [
    {
      id: "ev-note-grounded-1",
      title: "K-5 UTF-8 Byte Grounding",
      targetKind: "note",
      status: "grounded",
      sourceId: "note-quickstart-guide",
      sourcePath: `${cleanRoot}/notes/quickstart-note.md`,
      quote: groundedQuote,
      quoteSha256: groundedSpan.quoteSha256,
      k5Span: groundedSpan,
      docTitle: "quickstart-note.md",
    },
    {
      id: "ev-visual-grounded-1",
      title: "L0 Multimodal Reader OCR Anchor",
      targetKind: "visual",
      status: "grounded",
      sourceId: "media-kvcs-chronicles",
      sourcePath: `${cleanRoot}/media/kvcs-chronicles-ch1.cbz`,
      quote: visualTranscript,
      quoteSha256: computeUtf8Sha256Hex(visualTranscript),
      visualAnchorId: primaryVisualAnchor?.id ?? "demo-anchor-ocr-1",
      pageIndex: primaryVisualAnchor?.pageIndex ?? 0,
      docTitle: "kvcs-chronicles-ch1.cbz",
    },
    {
      id: "ev-note-relocated-1",
      title: "Relocated Citation Checklist",
      targetKind: "note",
      status: "relocated",
      sourceId: "note-k5-offsets",
      sourcePath: `${cleanRoot}/notes/k5-offsets-spec.md`,
      previousPath: "$KVERIA_VAULT_PATH/legacy-notes/k5-offsets-spec.md",
      quote: relocatedQuote,
      quoteSha256: relocatedSpan.quoteSha256,
      k5Span: relocatedSpan,
      docTitle: "k5-offsets-spec.md",
    },
    {
      id: "ev-note-stale-1",
      title: "Outdated Summary Digest",
      targetKind: "note",
      status: "stale",
      sourceId: "note-stale-summary",
      sourcePath: `${cleanRoot}/notes/stale-summary.md`,
      quote: staleQuote,
      quoteSha256: staleSpan.quoteSha256,
      k5Span: staleSpan,
      docTitle: "stale-summary.md",
      verificationReason: "hash-mismatch",
    },
  ];
}

/**
 * Counts how many evidence cards are currently in the `"grounded"` state.
 *
 * @param cards Evidence cards collection.
 * @returns Number of grounded cards.
 */
export function countGroundedEvidenceCards(
  cards: readonly EvidenceCard[],
): number {
  let count = 0;
  for (const card of cards) {
    if (card.status === "grounded") {
      count += 1;
    }
  }
  return count;
}
