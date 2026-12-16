import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  isSafeEditorImageSrc,
  parseKveriaAnchorUri,
  validateVisualAnnotationBbox,
  type LocaleId,
  type VisualAnchorPreview,
} from "@kveria/core";
import { getEditorTranslations } from "./i18n.ts";

/** Resolver providing a safe preview descriptor for a `kveria://anchor/...` link. */
export type AnchorPreviewResolver = (
  uri: string,
) => VisualAnchorPreview | null | Promise<VisualAnchorPreview | null>;

/** Layout styles and safe image source for rendering a cropped anchor region. */
export interface AnchorCropLayout {
  readonly imageSrc: string;
  readonly containerStyle: CSSProperties;
  readonly imageStyle: CSSProperties;
}

/** Props accepted by `AnchorLinkPreview`. */
export interface AnchorLinkPreviewProps {
  readonly uri: string;
  readonly locale: LocaleId;
  readonly label?: string;
  readonly preview?: VisualAnchorPreview | null;
  readonly resolvePreview?: AnchorPreviewResolver;
  readonly onJump?: (uri: string) => void;
  readonly children?: ReactNode;
}

/**
 * Validates and returns a canonical `kveria://anchor/...` href, or `null` when
 * the string is malformed or uses any other scheme.
 *
 * @param href Raw Markdown link destination.
 * @returns Safe canonical anchor URI string or `null`.
 */
export function parseSafeAnchorHref(href: string | undefined): string | null {
  if (href === undefined) {
    return null;
  }
  const trimmed = href.trim();
  if (!trimmed.toLowerCase().startsWith("kveria://anchor/")) {
    return null;
  }
  try {
    parseKveriaAnchorUri(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}

function isSafeAnchorImageSrc(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  if (lower.startsWith("kveria-media://")) {
    return isSafeEditorImageSrc(raw.trim());
  }
  if (lower.startsWith("data:image/")) {
    return isSafeEditorImageSrc(raw.trim());
  }
  return false;
}

/**
 * Computes safe CSS crop layout for a resolved anchor preview. Only scoped
 * `kveria-media://` image URLs or sanitized raster `data:image/*` URLs are
 * accepted; PDF/comic/metadata fallbacks return `null`.
 *
 * @param preview Resolved anchor preview descriptor.
 * @returns Crop layout or `null` when no safe raster/frame source exists.
 */
export function computeAnchorCropLayout(
  preview: VisualAnchorPreview,
): AnchorCropLayout | null {
  if (preview.kind !== "image" && preview.kind !== "comic") {
    return null;
  }
  if (!validateVisualAnnotationBbox(preview.normalizedBbox)) {
    return null;
  }
  const rawSrc =
    preview.kind === "image"
      ? (preview.mediaUrl ?? "")
      : (preview.previewDataUrl ?? "");
  if (!isSafeAnchorImageSrc(rawSrc)) {
    return null;
  }
  const bbox = preview.normalizedBbox;
  const width =
    preview.imageWidth !== undefined && preview.imageWidth > 0
      ? preview.imageWidth
      : 1;
  const height =
    preview.imageHeight !== undefined && preview.imageHeight > 0
      ? preview.imageHeight
      : 1;
  const regionAspect = (bbox.width * width) / (bbox.height * height);
  const safeAspect =
    Number.isFinite(regionAspect) && regionAspect > 0.05 && regionAspect < 20
      ? regionAspect
      : 4 / 3;
  return {
    imageSrc: rawSrc,
    containerStyle: {
      position: "relative",
      overflow: "hidden",
      width: "6.75rem",
      aspectRatio: String(safeAspect),
      maxHeight: "5rem",
      borderRadius: "0.35rem",
      border: "1px solid var(--border-subtle)",
      backgroundColor: "var(--surface-panel)",
    },
    imageStyle: {
      position: "absolute",
      maxWidth: "none",
      left: `${-(bbox.x / bbox.width) * 100}%`,
      top: `${-(bbox.y / bbox.height) * 100}%`,
      width: `${100 / bbox.width}%`,
      height: `${100 / bbox.height}%`,
      objectFit: "fill",
    },
  };
}

/**
 * Accessible inline visual anchor link with safe cropped thumbnail preview and
 * click-to-jump navigation. Never injects HTML (`innerHTML`) and rejects
 * malformed `kveria://anchor/...` URIs.
 *
 * @param props Anchor URI, locale, optional preview/resolver, and jump callback.
 * @returns Anchor element with optional cropped thumbnail preview.
 */
export function AnchorLinkPreview({
  uri,
  locale,
  label,
  preview,
  resolvePreview,
  onJump,
  children,
}: AnchorLinkPreviewProps) {
  const t = getEditorTranslations(locale);
  const safeUri = parseSafeAnchorHref(uri);
  const pendingRef = useRef<Promise<VisualAnchorPreview | null> | null>(null);
  const [resolvedPreview, setResolvedPreview] =
    useState<VisualAnchorPreview | null>(() => {
      if (preview !== undefined) {
        return preview;
      }
      if (resolvePreview === undefined || safeUri === null) {
        return null;
      }
      const result = resolvePreview(safeUri);
      if (
        result !== null &&
        typeof result === "object" &&
        "then" in result &&
        typeof result.then === "function"
      ) {
        pendingRef.current = result;
        return null;
      }
      return (result as VisualAnchorPreview | null) ?? null;
    });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (preview !== undefined) {
      setResolvedPreview(preview);
      return;
    }
    const pending = pendingRef.current;
    if (pending === null) {
      return;
    }
    pendingRef.current = null;
    let cancelled = false;
    setLoading(true);
    void pending
      .then((value) => {
        if (!cancelled) {
          setResolvedPreview(value);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedPreview(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [preview, safeUri]);

  if (safeUri === null) {
    return (
      <span
        data-testid="kveria-anchor-invalid"
        className="cm-kv-anchor-invalid"
      >
        {children ?? uri}
      </span>
    );
  }

  const parsed = parseKveriaAnchorUri(safeUri);
  const crop =
    resolvedPreview !== null ? computeAnchorCropLayout(resolvedPreview) : null;
  const fallbackLabel = `${t.anchorLinkLabel} · ${parsed.pageOrEntry}`;
  const tooltipParts = [
    resolvedPreview?.marginNote?.trim(),
    resolvedPreview?.ocrText?.trim(),
  ].filter((part): part is string => part !== undefined && part.length > 0);
  const title =
    tooltipParts.length > 0 ? tooltipParts.join(" — ") : fallbackLabel;
  const kind = resolvedPreview?.kind ?? (loading ? "loading" : "unloaded");

  return (
    <a
      href={safeUri}
      rel="noopener noreferrer"
      data-testid="kveria-anchor-link"
      data-anchor-uri={safeUri}
      data-anchor-kind={kind}
      title={title}
      className="cm-kv-anchor-link kveria-anchor-preview inline-flex flex-wrap items-center gap-1.5 rounded border px-1.5 py-0.5 align-middle no-underline"
      style={{
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--surface-panel)",
      }}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onJump?.(safeUri);
      }}
    >
      {crop !== null && (
        <span
          data-testid="kveria-anchor-thumbnail"
          className="kveria-anchor-thumb inline-block shrink-0"
          style={crop.containerStyle}
        >
          <img
            src={crop.imageSrc}
            alt=""
            draggable={false}
            loading="lazy"
            style={crop.imageStyle}
          />
        </span>
      )}
      {crop === null && resolvedPreview?.kind === "pdf" && (
        <span
          data-testid="kveria-anchor-pdf-badge"
          className="kveria-anchor-pdf-badge rounded border px-1.5 py-0.5 text-[11px] font-semibold"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          {t.anchorPdfBadge.replace(
            "{page}",
            String(resolvedPreview.pageIndex + 1),
          )}
        </span>
      )}
      {crop === null &&
        (resolvedPreview?.kind === "unavailable" ||
          resolvedPreview?.kind === "comic") && (
          <span
            data-testid="kveria-anchor-unavailable"
            className="kveria-anchor-unavailable text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.anchorPreviewUnavailable}
          </span>
        )}
      {loading && resolvedPreview === null && (
        <span
          data-testid="kveria-anchor-loading"
          className="text-[11px]"
          style={{ color: "var(--text-muted)" }}
        >
          {t.anchorPreviewLoading}
        </span>
      )}
      <span className="kveria-anchor-label font-medium">
        {children ?? label ?? fallbackLabel}
      </span>
      <span
        aria-hidden="true"
        className="kveria-anchor-open-hint text-[11px]"
        style={{ color: "var(--accent-primary)" }}
      >
        {t.anchorOpenReader}
      </span>
    </a>
  );
}
