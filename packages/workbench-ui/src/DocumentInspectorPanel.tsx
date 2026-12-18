import {
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  extractVaultLinks,
  getPosixDirname,
  normalizePosixPath,
  resolvePosixPath,
  type LocaleId,
  type VaultManifest,
} from "@kveria/core";
import { utf8ByteLength } from "@kveria/editor";
import {
  getWorkbenchTranslations,
  type EvidenceCard,
  type NoteHeadingOutlineItem,
  type VaultExplorerNode,
} from "@kveria/workbench-state";
import { IconShield } from "./Icons.tsx";

/** Selectable sections of the Document Inspector sidebar. */
export type DocumentInspectorTabId = "outline" | "backlinks" | "properties";

/** Resolved inbound link pointing from another Vault note to the active note. */
export interface DocumentBacklinkItem {
  readonly sourceNodeId: string;
  readonly sourcePath: string;
  readonly sourceTitle: string;
  readonly rawTarget: string;
  readonly rawMatch: string;
  readonly anchor: string | null;
  readonly lineNumber: number;
  readonly contextSnippet: string;
}

/** Derived document properties displayed in the Properties tab. */
export interface DocumentPropertiesSummary {
  readonly path: string | null;
  readonly title: string;
  readonly docId: string;
  readonly sourceRefId: string | null;
  readonly status: string | null;
  readonly kind: "note" | "media" | "unknown";
  readonly wordCount: number;
  readonly charCount: number;
  readonly utf8Bytes: number;
  readonly lineCount: number;
  readonly headingCount: number;
  readonly outgoingLinkCount: number;
}

/** Props accepted by `DocumentInspectorPanel`. */
export interface DocumentInspectorPanelProps {
  readonly locale: LocaleId;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId?: "notes" | "graph" | "reader" | "evidence" | "agents";
  readonly documentText: string;
  readonly activeNotePath: string | null;
  readonly explorerSources?: readonly VaultExplorerNode[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly groundedCardCount?: number;
  readonly widthStyle?: string;
  readonly initialTab?: DocumentInspectorTabId;
  readonly onSelectHeading: (utf16Offset: number) => void;
  readonly onJumpToEvidenceCard: (cardId: string) => void;
  readonly onOpenBacklink?: (sourcePath: string) => void;
}

/**
 * Extracts ATX Markdown headings (`#`..`######`) outside fenced code blocks
 * along with their exact UTF-16 character offset for click-to-scroll outline
 * navigation.
 *
 * Complexity: Time `O(N)`, Space `O(H)` where `N` is document length and `H`
 * is heading count.
 *
 * @param markdownText Active Markdown buffer text.
 * @returns Ordered list of `NoteHeadingOutlineItem` entries.
 */
export function extractMarkdownHeadingOutline(
  markdownText: string,
): readonly NoteHeadingOutlineItem[] {
  const items: NoteHeadingOutlineItem[] = [];
  const lines = markdownText.split(/\r?\n/);
  let utf16Offset = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const rawLines = markdownText.match(/[^\n]*\n|[^\n]+/g) ?? [];
  let lineIndex = 0;
  for (const rawLine of rawLines) {
    const trimmedLine = (lines[lineIndex] ?? rawLine).trimEnd();
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(trimmedLine);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1] ?? "```";
      const ch = marker[0] ?? "`";
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = marker.length;
      } else if (ch === fenceChar && marker.length >= fenceLen) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
    } else if (!inFence) {
      const headingPrefix = /^ {0,3}(#{1,6})[ \t]+/.exec(trimmedLine);
      if (headingPrefix !== null) {
        const hashes = headingPrefix[1] ?? "#";
        const remainder = trimmedLine.slice(headingPrefix[0].length);
        let contentEnd = remainder.length;
        let hashStart = contentEnd;
        while (hashStart > 0 && remainder[hashStart - 1] === "#") {
          hashStart -= 1;
        }
        if (hashStart < contentEnd) {
          let whitespaceStart = hashStart;
          while (
            whitespaceStart > 0 &&
            (remainder[whitespaceStart - 1] === " " ||
              remainder[whitespaceStart - 1] === "\t")
          ) {
            whitespaceStart -= 1;
          }
          if (whitespaceStart < hashStart && whitespaceStart > 0) {
            contentEnd = whitespaceStart;
          }
        }
        const text = remainder.slice(0, contentEnd).trim();
        if (text.length > 0) {
          items.push({
            level: hashes.length,
            text,
            lineNumber: lineIndex + 1,
            utf16Offset,
          });
        }
      }
    }
    utf16Offset += rawLine.length;
    lineIndex += 1;
  }

  return items;
}

/**
 * Computes word, character, UTF-8 byte, and line statistics for a note buffer.
 *
 * @param markdownText Active note text.
 * @returns Immutable note metrics.
 */
export function computeNoteStatistics(markdownText: string): {
  readonly words: number;
  readonly chars: number;
  readonly utf8Bytes: number;
  readonly lines: number;
} {
  const trimmed = markdownText.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
  const lines =
    markdownText.length === 0 ? 0 : markdownText.split(/\r?\n/).length;
  return {
    words,
    chars: markdownText.length,
    utf8Bytes: utf8ByteLength(markdownText),
    lines,
  };
}

function collectNoteNodes(
  nodes: readonly VaultExplorerNode[],
  out: VaultExplorerNode[] = [],
): VaultExplorerNode[] {
  for (const node of nodes) {
    if (node.kind === "note") {
      out.push(node);
    }
    if (node.children !== undefined) {
      collectNoteNodes(node.children, out);
    }
  }
  return out;
}

function findNodeByPath(
  nodes: readonly VaultExplorerNode[],
  targetPath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node;
    }
    if (node.children !== undefined) {
      const match = findNodeByPath(node.children, targetPath);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function basenamePosix(posixPath: string): string {
  let end = posixPath.length;
  while (end > 0 && posixPath.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  const trimmed = posixPath.slice(0, end);
  const idx = trimmed.lastIndexOf("/");
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

function stripMarkdownExtension(name: string): string {
  return /\.md$/i.test(name) ? name.slice(0, -3) : name;
}

function resolveLinkTargetPath(sourcePath: string, rawTarget: string): string {
  const target = rawTarget.trim();
  if (target.startsWith("/")) {
    return normalizePosixPath(target.slice(1));
  }
  if (
    target.startsWith("./") ||
    target.startsWith("../") ||
    target.includes("/")
  ) {
    return resolvePosixPath(getPosixDirname(sourcePath), target);
  }
  return normalizePosixPath(target);
}

function linkTargetsActiveNote(
  sourcePath: string,
  rawTarget: string,
  activeNotePath: string,
): boolean {
  const target = rawTarget.trim();
  if (
    target.length === 0 ||
    target.toLowerCase().startsWith("kveria-media://")
  ) {
    return false;
  }
  const activeNormalized = normalizePosixPath(activeNotePath).toLowerCase();
  const activeBase = basenamePosix(activeNormalized);
  const activeStem = stripMarkdownExtension(activeBase);
  const targetLower = target.toLowerCase();

  if (!target.includes("/")) {
    const targetStem = stripMarkdownExtension(targetLower);
    return targetStem === activeStem || targetLower === activeBase;
  }

  const resolved = resolveLinkTargetPath(sourcePath, target).toLowerCase();
  if (resolved === activeNormalized) {
    return true;
  }
  return (
    activeNormalized.endsWith(`/${resolved}`) ||
    activeNormalized.endsWith(`/${stripMarkdownExtension(resolved)}.md`)
  );
}

function lineNumberAtOffset(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i += 1) {
    if (text.charCodeAt(i) === 0x0a) {
      line += 1;
    }
  }
  return line;
}

function lineSnippetAtOffset(
  text: string,
  offset: number,
  maxLength = 140,
): string {
  const start = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const lineEndIdx = text.indexOf("\n", offset);
  const rawLine = text.slice(
    start,
    lineEndIdx === -1 ? text.length : lineEndIdx,
  );
  const trimmed = rawLine.trim();
  return trimmed.length > maxLength
    ? `${trimmed.slice(0, maxLength - 1)}…`
    : trimmed;
}

/**
 * Computes inbound backlinks to `activeNotePath` across all note buffers in the
 * Vault Explorer tree using the shared browser-safe `extractVaultLinks` parser.
 *
 * Complexity: Time `O(T + L)`, Space `O(B)` where `T` is total source text and
 * `L` is parsed link count across Vault notes.
 *
 * @param activeNotePath Active note path, or `null` when no note is open.
 * @param explorerSources Vault Explorer source tree with note contents.
 * @returns Deterministic list of inbound links sorted by source path and offset.
 */
export function computeDocumentBacklinks(
  activeNotePath: string | null,
  explorerSources: readonly VaultExplorerNode[],
): readonly DocumentBacklinkItem[] {
  if (activeNotePath === null || activeNotePath.trim().length === 0) {
    return [];
  }
  const activeNormalized = normalizePosixPath(activeNotePath);
  const items: DocumentBacklinkItem[] = [];
  const notes = collectNoteNodes(explorerSources);
  for (const note of notes) {
    const notePath = normalizePosixPath(note.path);
    if (notePath === activeNormalized) {
      continue;
    }
    const text = note.documentText ?? "";
    if (text.length === 0) {
      continue;
    }
    const links = extractVaultLinks(text);
    for (const link of links) {
      if (!linkTargetsActiveNote(note.path, link.rawTarget, activeNormalized)) {
        continue;
      }
      items.push({
        sourceNodeId: note.id,
        sourcePath: note.path,
        sourceTitle: note.name,
        rawTarget: link.rawTarget,
        rawMatch: link.rawMatch,
        anchor: link.anchor,
        lineNumber: lineNumberAtOffset(text, link.start),
        contextSnippet: lineSnippetAtOffset(text, link.start),
      });
    }
  }
  items.sort((a, b) => {
    const byPath = a.sourcePath.localeCompare(b.sourcePath);
    if (byPath !== 0) {
      return byPath;
    }
    return a.lineNumber - b.lineNumber;
  });
  return items;
}

/**
 * Derives document properties (path, source, doc ID, type, status, and size
 * statistics) for the active document buffer.
 *
 * @param input Active document, Explorer tree, and Evidence cards.
 * @returns Immutable `DocumentPropertiesSummary`.
 */
function findNodeByPathSuffix(
  nodes: readonly VaultExplorerNode[],
  targetPath: string,
): VaultExplorerNode | null {
  const normalizedTarget = normalizePosixPath(targetPath).toLowerCase();
  const visit = (
    entries: readonly VaultExplorerNode[],
  ): VaultExplorerNode | null => {
    for (const entry of entries) {
      const normalizedPath = normalizePosixPath(entry.path).toLowerCase();
      if (
        normalizedPath === normalizedTarget ||
        normalizedPath.endsWith(`/${normalizedTarget}`)
      ) {
        return entry;
      }
      if (entry.children !== undefined) {
        const nested = visit(entry.children);
        if (nested !== null) {
          return nested;
        }
      }
    }
    return null;
  };
  return visit(nodes);
}

export function buildDocumentProperties(input: {
  readonly documentText: string;
  readonly activeNotePath: string | null;
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly evidenceCards: readonly EvidenceCard[];
}): DocumentPropertiesSummary {
  const { documentText, activeNotePath, explorerSources, evidenceCards } =
    input;
  const stats = computeNoteStatistics(documentText);
  const outline = extractMarkdownHeadingOutline(documentText);
  const outgoingLinkCount =
    activeNotePath === null ? 0 : extractVaultLinks(documentText).length;
  const node =
    activeNotePath !== null
      ? (findNodeByPath(explorerSources, activeNotePath) ??
        findNodeByPathSuffix(explorerSources, activeNotePath))
      : null;
  const matchingCard =
    activeNotePath !== null
      ? evidenceCards.find(
          (card) =>
            card.sourcePath === activeNotePath &&
            card.k5Span?.docId !== undefined,
        )
      : undefined;
  const title =
    node?.name ??
    (activeNotePath !== null ? basenamePosix(activeNotePath) : "Untitled");
  const docId =
    matchingCard?.k5Span?.docId ?? node?.id ?? activeNotePath ?? "untitled";
  const kind: DocumentPropertiesSummary["kind"] =
    node?.kind === "note"
      ? "note"
      : node?.kind === "media"
        ? "media"
        : activeNotePath === null
          ? "unknown"
          : "note";
  return {
    path: activeNotePath,
    title,
    docId,
    sourceRefId: node?.sourceRefId ?? null,
    status: node?.status ?? null,
    kind,
    wordCount: stats.words,
    charCount: stats.chars,
    utf8Bytes: stats.utf8Bytes,
    lineCount: stats.lines,
    headingCount: outline.length,
    outgoingLinkCount,
  };
}

/**
 * Renders the right-hand **Document Inspector** sidebar focused on the active
 * document's Outline, Backlinks, and Properties (lifting document inspection
 * out of the separate two-layer Context Inspector).
 *
 * @param props Active document, Vault manifest, Explorer tree, and navigation callbacks.
 * @returns Accessible complementary sidebar panel with ARIA tabs.
 */
export function DocumentInspectorPanel({
  locale,
  activeVault,
  activeTabId = "notes",
  documentText,
  activeNotePath,
  explorerSources = [],
  evidenceCards,
  groundedCardCount,
  widthStyle,
  initialTab = "outline",
  onSelectHeading,
  onJumpToEvidenceCard,
  onOpenBacklink,
}: DocumentInspectorPanelProps) {
  const t = getWorkbenchTranslations(locale);
  const idPrefix = useId();
  const [activeTab, setActiveTab] =
    useState<DocumentInspectorTabId>(initialTab);
  const tabRefs = useRef<
    Partial<Record<DocumentInspectorTabId, HTMLButtonElement | null>>
  >({});

  const outline = useMemo(
    () => extractMarkdownHeadingOutline(documentText),
    [documentText],
  );
  const stats = useMemo(
    () => computeNoteStatistics(documentText),
    [documentText],
  );
  const backlinks = useMemo(
    () => computeDocumentBacklinks(activeNotePath, explorerSources),
    [activeNotePath, explorerSources],
  );
  const properties = useMemo(
    () =>
      buildDocumentProperties({
        documentText,
        activeNotePath,
        explorerSources,
        evidenceCards,
      }),
    [documentText, activeNotePath, explorerSources, evidenceCards],
  );
  const primaryGroundedCard = useMemo(
    () =>
      evidenceCards.find((card) => card.status === "grounded") ??
      evidenceCards[0] ??
      null,
    [evidenceCards],
  );

  const tabs: readonly {
    readonly id: DocumentInspectorTabId;
    readonly label: string;
  }[] = [
    { id: "outline", label: t.documentInspectorTabOutline },
    { id: "backlinks", label: t.documentInspectorTabBacklinks },
    { id: "properties", label: t.documentInspectorTabProperties },
  ];

  const selectTab = (id: DocumentInspectorTabId): void => {
    setActiveTab(id);
  };

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
      return;
    }
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (index + delta + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex];
    if (nextTab === undefined) {
      return;
    }
    selectTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const tabId = (id: DocumentInspectorTabId): string => `${idPrefix}-tab-${id}`;
  const panelId = (id: DocumentInspectorTabId): string =>
    `${idPrefix}-panel-${id}`;

  return (
    <aside
      aria-label={t.inspectorPanelTitle}
      data-testid="kveria-document-inspector"
      className={
        widthStyle !== undefined
          ? "kveria-document-sidebar min-w-48 shrink-0 space-y-3 border-l p-3 text-xs"
          : "kveria-document-sidebar w-72 shrink-0 space-y-3 border-l p-3 text-xs"
      }
      style={{
        ...(widthStyle !== undefined ? { width: widthStyle } : {}),
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <h2 className="text-sm font-semibold">{t.inspectorPanelTitle}</h2>

      {activeVault === null ? (
        <p style={{ color: "var(--text-muted)" }}>{t.inspectorNoVault}</p>
      ) : (
        <>
          <div
            role="tablist"
            aria-label={t.documentInspectorTablistLabel}
            data-testid="kveria-document-inspector-tablist"
            className="kveria-segmented-tabs"
          >
            {tabs.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  id={tabId(tab.id)}
                  role="tab"
                  type="button"
                  data-testid={`kveria-document-inspector-tab-${tab.id}`}
                  aria-selected={selected}
                  aria-controls={panelId(tab.id)}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className="inline-flex min-h-6 flex-1 items-center justify-center rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <section
            id={panelId("outline")}
            role="tabpanel"
            aria-labelledby={tabId("outline")}
            data-testid="kveria-document-inspector-outline"
            hidden={activeTab !== "outline"}
            tabIndex={0}
            className="kveria-card space-y-2 p-3"
          >
            <h3 className="text-xs font-semibold">
              {t.inspectorOutlineHeading}
            </h3>
            {outline.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {activeTabId === "reader"
                  ? t.inspectorMediaOutlineEmpty
                  : t.inspectorOutlineEmpty}
              </p>
            ) : (
              <ul className="space-y-1">
                {outline.map((item) => (
                  <li
                    key={`${item.lineNumber}-${item.text}`}
                    style={{ paddingLeft: `${(item.level - 1) * 10}px` }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectHeading(item.utf16Offset)}
                      className="w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] hover:underline"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {"#".repeat(item.level)} {item.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            id={panelId("backlinks")}
            role="tabpanel"
            aria-labelledby={tabId("backlinks")}
            data-testid="kveria-document-inspector-backlinks"
            hidden={activeTab !== "backlinks"}
            tabIndex={0}
            className="kveria-card space-y-2 p-3"
          >
            <h3 className="text-xs font-semibold">
              {t.documentInspectorBacklinksHeading.replace(
                "{count}",
                String(backlinks.length),
              )}
            </h3>
            {backlinks.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {t.documentInspectorBacklinksEmpty}
              </p>
            ) : (
              <ul className="space-y-2">
                {backlinks.map((backlink, index) => (
                  <li
                    key={`${backlink.sourceNodeId}-${backlink.lineNumber}-${index}`}
                    data-testid={`kveria-document-backlink-${index}`}
                    className="space-y-1 rounded border p-2 text-[11px]"
                    style={{
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">
                        {backlink.sourceTitle}
                      </span>
                      <code className="shrink-0 font-mono text-[10px] opacity-75">
                        L{backlink.lineNumber}
                      </code>
                    </div>
                    <code
                      className="block truncate font-mono text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                      title={backlink.sourcePath}
                    >
                      {backlink.sourcePath}
                    </code>
                    <p
                      className="line-clamp-2 italic"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {backlink.contextSnippet}
                    </p>
                    {onOpenBacklink !== undefined && (
                      <button
                        type="button"
                        data-testid={`kveria-document-backlink-open-${index}`}
                        onClick={() => onOpenBacklink(backlink.sourcePath)}
                        className="kveria-btn px-2 py-0.5 text-[10px] font-semibold"
                      >
                        {t.documentInspectorBacklinkOpen}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            id={panelId("properties")}
            role="tabpanel"
            aria-labelledby={tabId("properties")}
            data-testid="kveria-document-inspector-properties"
            hidden={activeTab !== "properties"}
            tabIndex={0}
            className="space-y-3"
          >
            <section className="kveria-card space-y-2 p-3">
              <h3 className="text-xs font-semibold">
                {t.documentInspectorPropertiesHeading}
              </h3>
              <dl className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="col-span-2">
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropPath}
                  </dt>
                  <dd
                    data-testid="kveria-document-property-path"
                    className="truncate font-mono text-[10px]"
                    title={properties.path ?? undefined}
                  >
                    {properties.path ?? t.documentInspectorPropUnavailable}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropType}
                  </dt>
                  <dd data-testid="kveria-document-property-type">
                    {properties.kind === "media"
                      ? t.documentInspectorTypeMedia
                      : properties.kind === "note"
                        ? t.documentInspectorTypeNote
                        : t.documentInspectorPropUnavailable}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropDocId}
                  </dt>
                  <dd
                    data-testid="kveria-document-property-doc-id"
                    className="truncate font-mono text-[10px]"
                    title={properties.docId}
                  >
                    {properties.docId}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropSource}
                  </dt>
                  <dd data-testid="kveria-document-property-source">
                    {properties.sourceRefId ??
                      t.documentInspectorPropUnavailable}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropStatus}
                  </dt>
                  <dd data-testid="kveria-document-property-status">
                    {properties.status ?? t.documentInspectorPropUnavailable}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropHeadings}
                  </dt>
                  <dd
                    data-testid="kveria-document-property-headings"
                    className="font-semibold"
                  >
                    {properties.headingCount}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.documentInspectorPropLinks}
                  </dt>
                  <dd
                    data-testid="kveria-document-property-links"
                    className="font-semibold"
                  >
                    {properties.outgoingLinkCount}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="kveria-card space-y-2 p-3">
              <h3 className="text-xs font-semibold">
                {t.inspectorStatsHeading}
              </h3>
              <dl className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.inspectorStatsWords}
                  </dt>
                  <dd
                    data-testid="kveria-inspector-words"
                    className="font-semibold"
                  >
                    {stats.words}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.inspectorStatsChars}
                  </dt>
                  <dd className="font-semibold">{stats.chars}</dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.inspectorStatsBytes}
                  </dt>
                  <dd className="font-semibold">{stats.utf8Bytes}</dd>
                </div>
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.inspectorStatsLines}
                  </dt>
                  <dd className="font-semibold">{stats.lines}</dd>
                </div>
              </dl>
            </section>

            <section className="kveria-card space-y-2 p-3">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                <IconShield size={13} />
                <span>{t.inspectorGroundHeading}</span>
              </h3>
              {primaryGroundedCard === null ? (
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.inspectorGroundEmpty}
                </p>
              ) : activeTabId === "evidence" ? (
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {groundedCardCount ??
                    evidenceCards.filter((c) => c.status === "grounded")
                      .length}{" "}
                  / {evidenceCards.length} {t.evidenceFilterGrounded}
                </p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  <div className="font-semibold">
                    {primaryGroundedCard.title}
                  </div>
                  <blockquote
                    className="line-clamp-2 border-l-2 pl-2 italic"
                    style={{
                      borderColor: "var(--accent-primary)",
                      color: "var(--text-muted)",
                    }}
                  >
                    {primaryGroundedCard.quote}
                  </blockquote>
                  <div className="font-mono text-[10px]">
                    {primaryGroundedCard.quoteSha256.slice(0, 12)}
                  </div>
                  <button
                    type="button"
                    onClick={() => onJumpToEvidenceCard(primaryGroundedCard.id)}
                    className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-[11px] font-semibold"
                  >
                    {t.evidenceJumpActionPrefix}
                  </button>
                </div>
              )}
            </section>

            <section className="kveria-card space-y-1.5 p-3 text-[11px]">
              <h3 className="text-xs font-semibold">
                {t.inspectorVaultHeading}
              </h3>
              <div className="font-medium">{activeVault.name}</div>
              <div style={{ color: "var(--text-muted)" }}>
                {t.inspectorVaultSourcesCount}: {activeVault.sources.length}
              </div>
            </section>
          </section>
        </>
      )}
    </aside>
  );
}
