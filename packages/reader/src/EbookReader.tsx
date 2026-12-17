import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { LocaleId } from "@kveria/core";
import {
  isSafeEbookImageDataUrl,
  type EbookBlock,
  type EbookDocument,
} from "./ebook.ts";
import { getReaderTranslations } from "./i18n.ts";

/** Props accepted by `EbookReader`. */
export interface EbookReaderProps {
  readonly locale: LocaleId;
  readonly book: EbookDocument | null;
  readonly title?: string;
  readonly chapterIndex?: number;
  readonly errorMessage?: string | null;
  readonly isFullscreen?: boolean;
  readonly onToggleFullscreen?: () => void;
  readonly onChapterChange?: (chapterIndex: number) => void;
}

function clampChapterIndex(index: number, chapterCount: number): number {
  if (chapterCount <= 0) {
    return 0;
  }
  const truncated = Number.isFinite(index) ? Math.trunc(index) : 0;
  return Math.max(0, Math.min(chapterCount - 1, truncated));
}

function validImageDimension(value: number | undefined): number | undefined {
  if (
    value === undefined ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 100_000
  ) {
    return undefined;
  }
  return Math.round(value);
}

function validSpan(value: number | undefined): number | undefined {
  if (
    value === undefined ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 100
  ) {
    return undefined;
  }
  return value;
}

function renderBlockList(
  blocks: readonly EbookBlock[],
  imageAltFallback: string,
): readonly ReactNode[] {
  const rendered: ReactNode[] = [];
  let index = 0;

  while (index < blocks.length) {
    const block = blocks[index]!;

    if (block.kind === "list-item") {
      const listItems: EbookBlock[] = [];
      while (index < blocks.length && blocks[index]!.kind === "list-item") {
        listItems.push(blocks[index]!);
        index += 1;
      }
      const firstItem = listItems[0]!;
      rendered.push(
        <ul
          key={`list-${firstItem.id}`}
          role="list"
          className="kveria-ebook-list my-2 list-none space-y-1 pl-0"
        >
          {listItems.map((item) => {
            const depth = Math.max(0, Math.min(item.depth ?? 0, 6));
            return (
              <li
                key={item.id}
                data-testid="kveria-ebook-list-item"
                style={{ marginInlineStart: `${depth * 1.25}rem` }}
              >
                {item.text}
              </li>
            );
          })}
        </ul>,
      );
      continue;
    }

    index += 1;

    if (block.kind === "heading") {
      const depth = Math.max(1, Math.min(block.depth ?? 1, 4));
      const headingTag = depth <= 1 ? "h2" : depth === 2 ? "h3" : "h4";
      const Heading = headingTag;
      rendered.push(
        <Heading
          key={block.id}
          data-testid="kveria-ebook-heading"
          className={
            depth <= 1
              ? "mt-4 mb-2 text-lg font-semibold first:mt-0"
              : "mt-3 mb-1.5 text-base font-semibold"
          }
        >
          {block.text}
        </Heading>,
      );
      continue;
    }

    if (block.kind === "paragraph") {
      rendered.push(
        <p
          key={block.id}
          data-testid="kveria-ebook-paragraph"
          className="my-2 text-sm leading-relaxed"
        >
          {block.text}
        </p>,
      );
      continue;
    }

    if (block.kind === "blockquote") {
      rendered.push(
        <blockquote
          key={block.id}
          data-testid="kveria-ebook-blockquote"
          className="my-3 border-l-2 pl-3 text-sm italic"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {block.text}
        </blockquote>,
      );
      continue;
    }

    if (block.kind === "code") {
      rendered.push(
        <pre
          key={block.id}
          data-testid="kveria-ebook-code-block"
          className="my-3 overflow-x-auto rounded p-3 font-mono text-xs leading-relaxed"
          style={{ backgroundColor: "var(--surface-code)" }}
        >
          <code>{block.text}</code>
        </pre>,
      );
      continue;
    }

    if (block.kind === "image") {
      const image = block.image;
      if (image === undefined || !isSafeEbookImageDataUrl(image.src)) {
        continue;
      }
      const width = validImageDimension(image.width);
      const height = validImageDimension(image.height);
      rendered.push(
        <figure key={block.id} className="my-3 flex flex-col items-center">
          <img
            data-testid="kveria-ebook-image"
            src={image.src}
            alt={image.alt ?? imageAltFallback}
            loading="lazy"
            decoding="async"
            {...(width !== undefined ? { width } : {})}
            {...(height !== undefined ? { height } : {})}
            className="max-h-[70vh] max-w-full rounded border object-contain"
            style={{ borderColor: "var(--border-subtle)" }}
          />
        </figure>,
      );
      continue;
    }

    if (block.kind === "table") {
      const table = block.table;
      if (table === undefined || table.rows.length === 0) {
        continue;
      }
      rendered.push(
        <div key={block.id} className="my-3 overflow-x-auto">
          <table
            data-testid="kveria-ebook-table"
            className="w-full border-collapse text-left text-sm"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={`${block.id}-row-${rowIndex}`}>
                  {row.cells.map((cell, cellIndex) => {
                    const Cell = cell.header ? "th" : "td";
                    const colSpan = validSpan(cell.colSpan);
                    const rowSpan = validSpan(cell.rowSpan);
                    return (
                      <Cell
                        key={`${block.id}-r${rowIndex}-c${cellIndex}`}
                        className="border px-2 py-1 align-top"
                        style={{ borderColor: "var(--border-subtle)" }}
                        {...(colSpan !== undefined ? { colSpan } : {})}
                        {...(rowSpan !== undefined ? { rowSpan } : {})}
                      >
                        {cell.text}
                      </Cell>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (block.kind === "separator") {
      rendered.push(
        <hr
          key={block.id}
          className="my-4"
          style={{ borderColor: "var(--border-subtle)" }}
        />,
      );
    }
  }

  return rendered;
}

/**
 * Accessible, CSP-safe React ebook reader for normalized `EbookDocument`
 * previews. Renders metadata, structured TOC, chapter navigation with keyboard
 * support (`ArrowLeft`/`ArrowRight`/`PageUp`/`PageDown`/`Home`/`End`), and
 * normalized headings, paragraphs, lists, quotes, code blocks, bounded
 * data-URL images, and tables via React elements only.
 *
 * @param props Normalized ebook document, active chapter state, and locale.
 * @returns Reader region element or localized error/empty state.
 */
export function EbookReader({
  locale,
  book,
  title,
  chapterIndex,
  errorMessage = null,
  isFullscreen = false,
  onToggleFullscreen,
  onChapterChange,
}: EbookReaderProps): ReactNode {
  const t = getReaderTranslations(locale);
  const sectionRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const wasFullscreenRef = useRef(isFullscreen);
  const [localChapterIndex, setLocalChapterIndex] = useState(0);

  useEffect(() => {
    const wasFullscreen = wasFullscreenRef.current;
    if (isFullscreen && !wasFullscreen) {
      sectionRef.current?.focus();
    } else if (!isFullscreen && wasFullscreen) {
      toggleRef.current?.focus();
    }
    wasFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);
  const chapters = book?.chapters ?? [];
  const rawChapterIndex = chapterIndex ?? localChapterIndex;
  const activeChapterIndex = clampChapterIndex(
    rawChapterIndex,
    chapters.length,
  );
  const activeChapter = chapters[activeChapterIndex];

  const setChapter = (nextIndex: number): void => {
    if (chapters.length === 0) {
      return;
    }
    const clamped = clampChapterIndex(nextIndex, chapters.length);
    if (chapterIndex === undefined) {
      setLocalChapterIndex(clamped);
    }
    onChapterChange?.(clamped);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (chapters.length === 0) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target !== null &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (event.key === "ArrowRight" || event.key === "PageDown") {
      event.preventDefault();
      setChapter(activeChapterIndex + 1);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault();
      setChapter(activeChapterIndex - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setChapter(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      setChapter(chapters.length - 1);
    }
  };

  const displayTitle =
    book?.metadata.title?.trim() || title?.trim() || t.ebookUntitled;
  const authors = book?.metadata.authors ?? [];
  const metadataDescription = book?.metadata.description?.trim();
  const tocEntries = book?.tocFlat ?? [];
  const renderedBlocks = useMemo(
    () =>
      activeChapter !== undefined
        ? renderBlockList(activeChapter.blocks, t.ebookImageAlt)
        : [],
    [activeChapter, t.ebookImageAlt],
  );

  const hasError = errorMessage !== null && errorMessage.trim().length > 0;
  const fullscreenLabel = isFullscreen ? t.fullscreenExit : t.fullscreenEnter;

  if (book === null || chapters.length === 0) {
    return (
      <section
        ref={sectionRef}
        aria-label={t.ebookReaderAriaLabel}
        data-testid="kveria-ebook-reader"
        data-fullscreen={isFullscreen ? "true" : "false"}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className={
          isFullscreen
            ? "kveria-ebook-reader flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-0"
            : "kveria-ebook-reader rounded-lg border"
        }
        style={{
          backgroundColor: "var(--surface-elevated)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        <header
          className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div
            role="toolbar"
            aria-label={t.toolbarAriaLabel}
            className="flex flex-wrap items-center gap-2 text-xs"
          >
            <button
              ref={toggleRef}
              type="button"
              data-testid="kveria-ebook-toggle-fullscreen"
              aria-pressed={isFullscreen}
              aria-label={fullscreenLabel}
              title={fullscreenLabel}
              onClick={() => onToggleFullscreen?.()}
              className="rounded border px-2 py-1 font-medium"
            >
              {fullscreenLabel}
            </button>
          </div>
        </header>
        {hasError ? (
          <div
            role="alert"
            data-testid="kveria-ebook-error"
            className="p-4 text-sm font-medium"
            style={{ color: "var(--status-danger)" }}
          >
            {errorMessage}
          </div>
        ) : (
          <p
            data-testid="kveria-ebook-empty"
            className="p-4 text-sm"
            style={{ color: "var(--text-muted)" }}
          >
            {t.ebookEmpty}
          </p>
        )}
      </section>
    );
  }

  return (
    <section
      ref={sectionRef}
      aria-label={t.ebookReaderAriaLabel}
      data-testid="kveria-ebook-reader"
      data-format={book.format}
      data-fullscreen={isFullscreen ? "true" : "false"}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={
        isFullscreen
          ? "kveria-ebook-reader flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-0"
          : "kveria-ebook-reader rounded-lg border"
      }
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div
          role="toolbar"
          aria-label={t.toolbarAriaLabel}
          className="flex flex-wrap items-center gap-2 text-xs"
        >
          <button
            type="button"
            data-testid="kveria-ebook-prev-chapter"
            disabled={activeChapterIndex <= 0}
            onClick={() => setChapter(activeChapterIndex - 1)}
            className="rounded border px-2 py-1 font-medium disabled:opacity-50"
          >
            {t.ebookPrevChapter}
          </button>
          <span
            data-testid="kveria-ebook-chapter-indicator"
            className="px-2 font-mono"
          >
            {t.ebookChapterLabel} {activeChapterIndex + 1} / {chapters.length}
          </span>
          <button
            type="button"
            data-testid="kveria-ebook-next-chapter"
            disabled={activeChapterIndex >= chapters.length - 1}
            onClick={() => setChapter(activeChapterIndex + 1)}
            className="rounded border px-2 py-1 font-medium disabled:opacity-50"
          >
            {t.ebookNextChapter}
          </button>
        </div>
        <h2
          className="min-w-0 flex-1 truncate text-sm font-semibold"
          data-testid="kveria-ebook-title"
        >
          {displayTitle}
        </h2>
        <button
          ref={toggleRef}
          type="button"
          data-testid="kveria-ebook-toggle-fullscreen"
          aria-pressed={isFullscreen}
          aria-label={fullscreenLabel}
          title={fullscreenLabel}
          onClick={() => onToggleFullscreen?.()}
          className="rounded border px-2 py-1 text-xs font-medium"
        >
          {fullscreenLabel}
        </button>
      </header>

      {hasError && (
        <div
          role="alert"
          data-testid="kveria-ebook-error"
          className="border-b px-3 py-2 text-xs font-medium"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--status-danger)",
          }}
        >
          {errorMessage}
        </div>
      )}

      <div
        className={
          isFullscreen
            ? "grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-auto p-4"
            : "grid grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_18rem]"
        }
      >
        <main
          data-testid="kveria-ebook-content"
          aria-label={activeChapter?.title ?? displayTitle}
          className="min-w-0"
        >
          <h1 className="sr-only">{displayTitle}</h1>
          {activeChapter !== undefined && (
            <article className="kveria-ebook-article mx-auto max-w-prose">
              <h2
                className="mb-3 text-lg font-semibold"
                data-testid="kveria-ebook-chapter-title"
              >
                {activeChapter.title}
              </h2>
              {renderedBlocks}
            </article>
          )}
        </main>

        {!isFullscreen && (
          <aside
            aria-label={t.ebookMetadataHeading}
            className="flex min-w-0 flex-col gap-4"
          >
            <section
              data-testid="kveria-ebook-metadata"
              className="rounded border p-3"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide">
                {t.ebookMetadataHeading}
              </h2>
              <dl className="space-y-1 text-xs">
                <div>
                  <dt
                    className="font-medium"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.ebookAuthorLabel}
                  </dt>
                  <dd>{authors.length > 0 ? authors.join(", ") : "—"}</dd>
                </div>
                {book.metadata.publisher !== undefined && (
                  <div>
                    <dt
                      className="font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.ebookPublisherLabel}
                    </dt>
                    <dd>{book.metadata.publisher}</dd>
                  </div>
                )}
                {book.metadata.language !== undefined && (
                  <div>
                    <dt
                      className="font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.ebookLanguageLabel}
                    </dt>
                    <dd>{book.metadata.language}</dd>
                  </div>
                )}
                {metadataDescription !== undefined &&
                  metadataDescription.length > 0 && (
                    <div>
                      <dt
                        className="font-medium"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {t.ebookDescriptionLabel}
                      </dt>
                      <dd className="whitespace-pre-line">
                        {metadataDescription}
                      </dd>
                    </div>
                  )}
              </dl>
            </section>

            <nav
              aria-label={t.ebookTocHeading}
              data-testid="kveria-ebook-toc"
              className="rounded border p-3"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide">
                {t.ebookTocHeading}
              </h2>
              {tocEntries.length > 0 ? (
                <ul className="space-y-1 text-xs">
                  {tocEntries.map((entry) => {
                    const isCurrent = entry.chapterIndex === activeChapterIndex;
                    return (
                      <li
                        key={entry.id}
                        style={{
                          paddingInlineStart: `${Math.min(entry.depth, 6) * 0.75}rem`,
                        }}
                      >
                        <button
                          type="button"
                          data-testid={`kveria-ebook-toc-entry-${entry.id}`}
                          disabled={entry.chapterIndex === null}
                          aria-current={isCurrent ? "page" : undefined}
                          onClick={() => {
                            if (entry.chapterIndex !== null) {
                              setChapter(entry.chapterIndex);
                            }
                          }}
                          className="w-full rounded px-1 py-0.5 text-left disabled:opacity-50"
                          style={
                            isCurrent
                              ? {
                                  backgroundColor:
                                    "var(--md-secondary-container)",
                                  color: "var(--md-on-secondary-container)",
                                }
                              : undefined
                          }
                        >
                          {entry.label}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <ul className="space-y-1 text-xs">
                  {chapters.map((chapter, index) => (
                    <li key={chapter.id}>
                      <button
                        type="button"
                        aria-current={
                          index === activeChapterIndex ? "page" : undefined
                        }
                        onClick={() => setChapter(index)}
                        className="w-full rounded px-1 py-0.5 text-left"
                        style={
                          index === activeChapterIndex
                            ? {
                                backgroundColor:
                                  "var(--md-secondary-container)",
                                color: "var(--md-on-secondary-container)",
                              }
                            : undefined
                        }
                      >
                        {chapter.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </nav>
          </aside>
        )}
      </div>
    </section>
  );
}
