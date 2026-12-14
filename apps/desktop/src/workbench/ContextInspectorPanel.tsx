import { useMemo } from "react";
import type { LocaleId, VaultManifest } from "@kveria/core";
import { utf8ByteLength } from "../editor/index.ts";
import { getWorkbenchTranslations } from "./i18n.ts";
import { IconShield } from "./Icons.tsx";
import type { EvidenceCard, NoteHeadingOutlineItem } from "./types.ts";

/** Props accepted by `ContextInspectorPanel`. */
export interface ContextInspectorPanelProps {
  readonly locale: LocaleId;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId?: "notes" | "graph" | "reader" | "evidence" | "agents";
  readonly documentText: string;
  readonly activeNotePath: string | null;
  readonly evidenceCards: readonly EvidenceCard[];
  readonly groundedCardCount?: number;
  readonly widthStyle?: string;
  readonly onSelectHeading: (utf16Offset: number) => void;
  readonly onJumpToEvidenceCard: (cardId: string) => void;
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
      const headingMatch = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/.exec(
        trimmedLine,
      );
      if (headingMatch !== null) {
        const hashes = headingMatch[1] ?? "#";
        const text = (headingMatch[2] ?? "").trim();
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

/**
 * Obsidian-style collapsible Right Context Inspector showing active note Outline,
 * live word/character/UTF-8 byte statistics, K-5 grounded summary card, and
 * active Vault metadata.
 *
 * @param props Active document, Vault, evidence cards, and navigation callbacks.
 * @returns Accessible complementary sidebar panel.
 */
export function ContextInspectorPanel({
  locale,
  activeVault,
  activeTabId = "notes",
  documentText,
  activeNotePath,
  evidenceCards,
  groundedCardCount,
  widthStyle,
  onSelectHeading,
  onJumpToEvidenceCard,
}: ContextInspectorPanelProps) {
  const t = getWorkbenchTranslations(locale);

  const outline = useMemo(
    () => extractMarkdownHeadingOutline(documentText),
    [documentText],
  );
  const stats = useMemo(
    () => computeNoteStatistics(documentText),
    [documentText],
  );
  const primaryGroundedCard = useMemo(
    () =>
      evidenceCards.find((card) => card.status === "grounded") ??
      evidenceCards[0] ??
      null,
    [evidenceCards],
  );

  return (
    <aside
      aria-label={t.inspectorPanelTitle}
      data-testid="kveria-context-inspector"
      className={
        widthStyle !== undefined
          ? "min-w-48 shrink-0 space-y-4 border-l p-3 text-xs"
          : "w-72 shrink-0 space-y-4 border-l p-3 text-xs"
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
          <section className="kveria-card space-y-2 p-3">
            <h3 className="text-xs font-semibold">
              {t.inspectorOutlineHeading}
            </h3>
            {outline.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {t.inspectorOutlineEmpty}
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

          <section className="kveria-card space-y-2 p-3">
            <h3 className="text-xs font-semibold">{t.inspectorStatsHeading}</h3>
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
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {t.inspectorGroundEmpty}
              </p>
            ) : activeTabId === "evidence" ? (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {groundedCardCount ??
                  evidenceCards.filter((c) => c.status === "grounded")
                    .length}{" "}
                / {evidenceCards.length} {t.evidenceFilterGrounded}
              </p>
            ) : (
              <div className="space-y-1.5 text-[11px]">
                <div className="font-semibold">{primaryGroundedCard.title}</div>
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
            <h3 className="text-xs font-semibold">{t.inspectorVaultHeading}</h3>
            <div className="font-medium">{activeVault.name}</div>
            <div style={{ color: "var(--text-muted)" }}>
              {t.inspectorVaultSourcesCount}: {activeVault.sources.length}
            </div>
            {activeNotePath !== null && (
              <div
                className="truncate font-mono text-[10px]"
                title={activeNotePath}
                style={{ color: "var(--text-muted)" }}
              >
                {activeNotePath}
              </div>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
