import {
  useMemo,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { emitSVG, layout } from "@vectojs/tex";
import {
  isSafeEditorImageSrc,
  type LocaleId,
  type ThemeMode,
} from "@kveria/core";
import {
  Streamdown,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  type Components,
} from "streamdown";
import type { EditorImageUrlResolver } from "./attachments.ts";
import { getEditorTranslations } from "./i18n.ts";

/** Props accepted by `StreamdownMathView`. */
export interface StreamdownMathViewProps {
  readonly markdown: string;
  readonly locale: LocaleId;
  readonly theme?: ThemeMode;
  readonly mode?: "static" | "streaming";
  readonly noteTitle?: string;
  readonly showInlineTitle?: boolean;
  readonly className?: string;
  readonly resolveImageUrl?: EditorImageUrlResolver;
  readonly onOpenExternalUrl?: (url: string) => void;
}

/** Result returned by `renderTexToSvgDataUrl`. */
export type TexRenderResult =
  | {
      readonly ok: true;
      readonly dataUrl: string;
      readonly widthPx: number;
      readonly heightPx: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

const MATH_FENCE_LANGUAGES: ReadonlySet<string> = new Set([
  "math",
  "latex",
  "tex",
]);

const EXTERNAL_LINK_PROTOCOLS: ReadonlySet<string> = new Set([
  "http:",
  "https:",
  "mailto:",
]);

function resolveExternalMarkdownHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (trimmed.length === 0) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (!EXTERNAL_LINK_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return null;
  }
  return trimmed;
}

interface MdastNode {
  type: string;
  value?: string;
  url?: string;
  lang?: string | null;
  children?: MdastNode[];
  data?: {
    hProperties?: Record<string, unknown>;
  };
}

/**
 * Splits a plain Markdown text run into text and inline/block TeX tokens while
 * respecting escaped `\$` and ignoring currency values like `$5 and $10`.
 */
function tokenizeTexText(raw: string): MdastNode[] | null {
  if (!raw.includes("$")) {
    return null;
  }
  const tokens: MdastNode[] = [];
  let cursor = 0;
  let plainStart = 0;

  while (cursor < raw.length) {
    const ch = raw[cursor];
    if (ch === "\\" && raw[cursor + 1] === "$") {
      cursor += 2;
      continue;
    }
    if (ch !== "$") {
      cursor += 1;
      continue;
    }

    const isDouble = raw[cursor + 1] === "$";
    const delim = isDouble ? "$$" : "$";
    const openEnd = cursor + delim.length;
    const closeIdx = findClosingDelimiter(raw, openEnd, delim);
    if (closeIdx === -1) {
      cursor = openEnd;
      continue;
    }

    const body = raw.slice(openEnd, closeIdx);
    const trimmed = body.trim();
    const validInline =
      isDouble ||
      (trimmed.length > 0 &&
        !/^\s/.test(body) &&
        !/\s$/.test(body) &&
        !body.includes("\n"));
    const validDouble = isDouble && trimmed.length > 0;

    if (!validInline && !validDouble) {
      cursor = openEnd;
      continue;
    }

    if (cursor > plainStart) {
      tokens.push({
        type: "text",
        value: raw.slice(plainStart, cursor).replaceAll("\\$", "$"),
      });
    }
    tokens.push({
      type: "inlineCode",
      value: trimmed,
      data: {
        hProperties: {
          className: [
            isDouble
              ? "language-kveria-math-block"
              : "language-kveria-math-inline",
          ],
        },
      },
    });
    cursor = closeIdx + delim.length;
    plainStart = cursor;
  }

  if (tokens.length === 0) {
    return null;
  }
  if (plainStart < raw.length) {
    tokens.push({
      type: "text",
      value: raw.slice(plainStart).replaceAll("\\$", "$"),
    });
  }
  return tokens;
}

function findClosingDelimiter(
  raw: string,
  fromIndex: number,
  delim: "$$" | "$",
): number {
  let i = fromIndex;
  while (i < raw.length) {
    if (raw[i] === "\\" && raw[i + 1] === "$") {
      i += 2;
      continue;
    }
    if (delim === "$$") {
      if (raw[i] === "$" && raw[i + 1] === "$") {
        return i;
      }
    } else if (raw[i] === "$" && raw[i + 1] !== "$") {
      return i;
    }
    i += 1;
  }
  return -1;
}

function remarkResolveAttachmentImages(
  resolveImageUrl?: EditorImageUrlResolver,
) {
  return (tree: MdastNode): void => {
    const walk = (node: MdastNode): void => {
      if (node.type === "image" && typeof node.url === "string") {
        const resolved =
          resolveImageUrl !== undefined ? resolveImageUrl(node.url) : node.url;
        if (resolved === null || !isSafeEditorImageSrc(resolved)) {
          node.url = "";
        } else {
          node.url = resolved;
        }
        return;
      }
      if (!Array.isArray(node.children)) {
        return;
      }
      for (const child of node.children) {
        if (child !== undefined) {
          walk(child);
        }
      }
    };
    walk(tree);
  };
}

function remarkVectoTexMath() {
  return (tree: MdastNode): void => {
    const walk = (node: MdastNode): void => {
      if (!Array.isArray(node.children)) {
        return;
      }
      for (let i = 0; i < node.children.length; i += 1) {
        const child = node.children[i];
        if (child === undefined) {
          continue;
        }
        if (
          child.type === "code" &&
          typeof child.lang === "string" &&
          MATH_FENCE_LANGUAGES.has(child.lang.toLowerCase())
        ) {
          child.lang = "kveria-math-block";
          continue;
        }
        if (
          child.type === "paragraph" &&
          Array.isArray(child.children) &&
          child.children.length === 1 &&
          child.children[0]?.type === "text" &&
          typeof child.children[0].value === "string"
        ) {
          const trimmed = child.children[0].value.trim();
          if (
            trimmed.startsWith("$$") &&
            trimmed.endsWith("$$") &&
            trimmed.length > 4
          ) {
            const inner = trimmed.slice(2, -2).trim();
            if (inner.length > 0) {
              node.children[i] = {
                type: "code",
                lang: "kveria-math-block",
                value: inner,
              };
              continue;
            }
          }
        }
        if (
          child.type === "code" ||
          child.type === "inlineCode" ||
          child.type === "link" ||
          child.type === "html"
        ) {
          continue;
        }
        if (child.type === "text" && typeof child.value === "string") {
          const replacement = tokenizeTexText(child.value);
          if (replacement !== null) {
            node.children.splice(i, 1, ...replacement);
            i += replacement.length - 1;
          }
          continue;
        }
        walk(child);
      }
    };
    walk(tree);
  };
}

/**
 * Compiles a TeX formula string via `@vectojs/tex` (`layout()` + `emitSVG()`)
 * into a self-contained `data:image/svg+xml;charset=utf-8,...` URI suitable for
 * strict `img-src 'self' data:` and `style-src 'self'` CSP environments.
 *
 * @param formula Raw TeX formula string without surrounding `$` delimiters.
 * @param options Rendering options (`displayMode`, stroke/fill `color`, `emPx`).
 * @returns Encoded SVG data URL with pixel bounds or structured error message.
 */
export function renderTexToSvgDataUrl(
  formula: string,
  options: {
    readonly displayMode?: boolean;
    readonly color?: string;
    readonly emPx?: number;
  } = {},
): TexRenderResult {
  const cleanFormula = formula.trim();
  if (cleanFormula.length === 0) {
    return { ok: false, error: "Empty TeX formula." };
  }
  const emPx = options.emPx ?? 16;
  const color = options.color ?? "#1e293b";
  try {
    const spanTree = layout(cleanFormula, {
      displayMode: options.displayMode ?? false,
    });
    const emitted = emitSVG(spanTree, {
      color,
      emPx,
      padEm: 0.12,
    });
    const encoded = encodeURIComponent(emitted.svg);
    return {
      ok: true,
      dataUrl: `data:image/svg+xml;charset=utf-8,${encoded}`,
      widthPx: Math.max(8, Math.round(emitted.width * emPx * 10) / 10),
      heightPx: Math.max(
        10,
        Math.round((emitted.height + emitted.depth) * emPx * 10) / 10,
      ),
    };
  } catch (error: unknown) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const DARK_FORMULA_THEMES: ReadonlySet<ThemeMode> = new Set<ThemeMode>([
  "dark",
  "obsidian",
  "midnight",
  "nord",
  "tokyo-night",
  "gruvbox",
  "catppuccin",
  "everforest",
]);

function resolveFormulaInkColor(theme: ThemeMode | undefined): string {
  if (theme !== undefined && DARK_FORMULA_THEMES.has(theme)) {
    return "#e2e8f0";
  }
  if (
    theme === "light" ||
    theme === "sepia" ||
    theme === "rose" ||
    theme === "solarized"
  ) {
    return "#1e293b";
  }
  if (typeof document !== "undefined") {
    const datasetTheme = document.documentElement.dataset.theme as
      ThemeMode | undefined;
    if (datasetTheme !== undefined && DARK_FORMULA_THEMES.has(datasetTheme)) {
      return "#e2e8f0";
    }
    if (
      datasetTheme === "light" ||
      datasetTheme === "sepia" ||
      datasetTheme === "rose" ||
      datasetTheme === "solarized"
    ) {
      return "#1e293b";
    }
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      return "#e2e8f0";
    }
  }
  return "#1e293b";
}

function extractPlainChildrenText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) {
    return (children as readonly ReactNode[])
      .map((item) => extractPlainChildrenText(item))
      .join("");
  }
  return "";
}

interface TexFormulaImgProps {
  readonly formula: string;
  readonly displayMode: boolean;
  readonly theme?: ThemeMode;
  readonly fallbackTitle: string;
}

function TexFormulaImg({
  formula,
  displayMode,
  theme,
  fallbackTitle,
}: TexFormulaImgProps) {
  const color = resolveFormulaInkColor(theme);
  const rendered = useMemo(
    () =>
      renderTexToSvgDataUrl(formula, {
        displayMode,
        color,
        emPx: displayMode ? 18 : 15,
      }),
    [formula, displayMode, color],
  );

  if (!rendered.ok) {
    return (
      <code
        data-testid="kveria-tex-fallback"
        title={`${fallbackTitle}: ${rendered.error}`}
        className="cm-kv-code"
      >
        {formula}
      </code>
    );
  }

  return (
    <img
      src={rendered.dataUrl}
      alt={formula}
      width={rendered.widthPx}
      height={rendered.heightPx}
      data-testid={
        displayMode ? "kveria-tex-block-img" : "kveria-tex-inline-img"
      }
      data-tex-display={displayMode ? "block" : "inline"}
      className={
        displayMode
          ? "my-2 inline-block max-w-full align-middle"
          : "mx-0.5 inline-block align-middle"
      }
    />
  );
}

/**
 * CSP-safe Markdown & TeX Reading View powered by `streamdown` (`rehype-sanitize`
 * active) and `@vectojs/tex` (`layout()` + `emitSVG()` rendered exclusively via
 * `data:image/svg+xml;charset=utf-8,...` `<img />` elements with zero `innerHTML`).
 *
 * @param props Markdown source, locale, theme, and streaming/static mode.
 * @returns Accessible reading-mode prose and math surface.
 */
export function StreamdownMathView({
  markdown,
  locale,
  theme = "system",
  mode = "static",
  noteTitle,
  showInlineTitle = true,
  className = "",
  resolveImageUrl,
  onOpenExternalUrl,
}: StreamdownMathViewProps) {
  const t = getEditorTranslations(locale);

  const components = useMemo<Components>(
    () => ({
      pre: ({ children }) => (
        <div className="kveria-reading-pre my-3">{children}</div>
      ),
      code: ({ className: codeClass, children, ...props }) => {
        const rawText = extractPlainChildrenText(children).replace(/\n$/, "");
        if (codeClass?.includes("language-kveria-math-block")) {
          return (
            <span className="kveria-tex-block my-3 flex justify-center overflow-x-auto">
              <TexFormulaImg
                formula={rawText}
                displayMode
                theme={theme}
                fallbackTitle={t.editorMathRenderError}
              />
            </span>
          );
        }
        if (codeClass?.includes("language-kveria-math-inline")) {
          return (
            <TexFormulaImg
              formula={rawText}
              displayMode={false}
              theme={theme}
              fallbackTitle={t.editorMathRenderError}
            />
          );
        }
        if (codeClass?.includes("language-")) {
          return (
            <pre
              className="overflow-x-auto rounded-lg border p-3 font-mono text-xs"
              style={{
                backgroundColor: "var(--surface-code)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <code className={codeClass} {...props}>
                {children}
              </code>
            </pre>
          );
        }
        return (
          <code className="cm-kv-code" {...props}>
            {children}
          </code>
        );
      },
      a: ({ href, children }) => {
        const anchorHref = typeof href === "string" ? href : undefined;
        const handleClick = (
          event: ReactMouseEvent<HTMLAnchorElement>,
        ): void => {
          if (event.defaultPrevented || anchorHref === undefined) {
            return;
          }
          const externalHref = resolveExternalMarkdownHref(anchorHref);
          if (externalHref === null) {
            return;
          }
          event.preventDefault();
          onOpenExternalUrl?.(externalHref);
        };
        return (
          <a
            href={href}
            rel="noopener noreferrer"
            className="cm-kv-link"
            onClick={handleClick}
          >
            {children}
          </a>
        );
      },
      img: ({ src, alt, title }) => {
        const rawSrc = typeof src === "string" ? src : "";
        const resolved =
          resolveImageUrl !== undefined ? resolveImageUrl(rawSrc) : rawSrc;
        if (resolved === null || !isSafeEditorImageSrc(resolved)) {
          return (
            <span className="cm-kv-image-blocked">[{alt ?? "image"}]</span>
          );
        }
        return (
          <img
            src={resolved}
            alt={alt ?? ""}
            title={title}
            loading="lazy"
            className="my-2 max-w-full rounded-lg border"
            style={{ borderColor: "var(--border-subtle)" }}
          />
        );
      },
      blockquote: ({ children }) => (
        <blockquote className="cm-kv-quote my-3">{children}</blockquote>
      ),
    }),
    [theme, t.editorMathRenderError, resolveImageUrl, onOpenExternalUrl],
  );

  const remarkPlugins = useMemo(
    () => [
      ...Object.values(defaultRemarkPlugins),
      remarkVectoTexMath,
      () => remarkResolveAttachmentImages(resolveImageUrl),
    ],
    [resolveImageUrl],
  );

  const rehypePlugins = useMemo(() => {
    const sanitizeEntry = defaultRehypePlugins.sanitize;
    const customizedSanitize =
      Array.isArray(sanitizeEntry) &&
      sanitizeEntry.length >= 2 &&
      typeof sanitizeEntry[1] === "object" &&
      sanitizeEntry[1] !== null
        ? ([
            sanitizeEntry[0],
            {
              ...(sanitizeEntry[1] as Record<string, unknown>),
              protocols: {
                ...((
                  sanitizeEntry[1] as {
                    readonly protocols?: Record<string, unknown>;
                  }
                ).protocols ?? {}),
                src: [
                  ...((
                    sanitizeEntry[1] as {
                      readonly protocols?: { readonly src?: readonly string[] };
                    }
                  ).protocols?.src ?? ["http", "https"]),
                  "kveria-media",
                ],
              },
            },
          ] as typeof sanitizeEntry)
        : sanitizeEntry;
    return [
      defaultRehypePlugins.raw,
      customizedSanitize,
      defaultRehypePlugins.undoubleClobberPrefix,
      defaultRehypePlugins.harden,
    ].filter(
      (plugin): plugin is NonNullable<typeof plugin> => plugin !== undefined,
    );
  }, []);

  return (
    <article
      data-testid="kveria-streamdown-reading-view"
      className={`kveria-reading-prose mx-auto space-y-3 rounded-xl border p-5 ${className}`}
      style={{
        maxWidth: "var(--kveria-editor-max-width, 56rem)",
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
        fontFamily: "var(--kveria-font-editor)",
        fontSize: "var(--kveria-font-editor-size, 0.9375rem)",
        lineHeight: "var(--kveria-editor-line-height, 1.65)",
      }}
    >
      {showInlineTitle &&
        noteTitle !== undefined &&
        noteTitle.trim().length > 0 && (
          <div
            data-testid="kveria-reading-inline-title"
            className="border-b pb-2 text-lg font-bold"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {noteTitle}
          </div>
        )}
      {markdown.trim().length === 0 ? (
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          {t.editorReadingModeEmpty}
        </p>
      ) : (
        <Streamdown
          mode={mode}
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          controls={{ code: false, table: false }}
          linkSafety={{ enabled: false }}
          urlTransform={(url, key) => {
            if (key === "src") {
              return isSafeEditorImageSrc(url) ? url : "";
            }
            const trimmed = url.trim();
            const normalizedScheme = trimmed
              .replace(/[\u0000-\u0020\u007f]+/g, "")
              .toLowerCase();
            if (
              normalizedScheme.startsWith("javascript:") ||
              normalizedScheme.startsWith("vbscript:") ||
              normalizedScheme.startsWith("data:")
            ) {
              return "";
            }
            return trimmed;
          }}
          components={components}
        >
          {markdown}
        </Streamdown>
      )}
    </article>
  );
}
