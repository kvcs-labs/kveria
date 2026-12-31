/**
 * CSP-safe LaTeX formula renderer for Canvas `math` node cards using
 * `@vectojs/tex` (`layout()` + `emitSVG()`).
 *
 * Emits self-contained `data:image/svg+xml;charset=utf-8,...` URLs so formulas
 * render inside `<img src={...}>` with zero `dangerouslySetInnerHTML` and zero
 * DOM XSS surface.
 */
import { emitSVG, layout } from "@vectojs/tex";

/** Hard character bound applied to LaTeX formulas rendered in Canvas cards. */
export const MAX_CANVAS_LATEX_CHARS = 4096;

/** Options accepted by {@link renderCanvasLatexToSvgDataUrl}. */
export interface CanvasLatexRenderOptions {
  /** Render in display (centered block) math mode (defaults to `true`). */
  readonly displayMode?: boolean;
  /** Ink color passed to `@vectojs/tex` SVG emitter (defaults to `#1e293b`). */
  readonly color?: string;
  /** Base em size in CSS pixels (defaults to `18`). */
  readonly emPx?: number;
}

/** Result returned by {@link renderCanvasLatexToSvgDataUrl}. */
export type CanvasLatexRenderResult =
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

/**
 * Compiles a TeX formula string via `@vectojs/tex` into a CSP-safe
 * `data:image/svg+xml;charset=utf-8,...` data URL.
 *
 * Time complexity: `O(L)` proportional to formula AST size `L`.
 * Space complexity: `O(L)`.
 *
 * @param latex Raw TeX formula string without surrounding `$` delimiters.
 * @param options Rendering mode, color, and font size options.
 * @returns Encoded SVG data URL with bounds, or structured error message.
 */
export function renderCanvasLatexToSvgDataUrl(
  latex: string,
  options: CanvasLatexRenderOptions = {},
): CanvasLatexRenderResult {
  const cleanFormula = latex.trim();
  if (cleanFormula.length === 0) {
    return { ok: false, error: "Empty LaTeX formula." };
  }
  if (cleanFormula.length > MAX_CANVAS_LATEX_CHARS) {
    return {
      ok: false,
      error: `LaTeX formula exceeds ${MAX_CANVAS_LATEX_CHARS} characters.`,
    };
  }
  const emPx =
    typeof options.emPx === "number" && Number.isFinite(options.emPx)
      ? Math.max(8, Math.min(64, options.emPx))
      : 18;
  const color =
    typeof options.color === "string" && options.color.trim().length > 0
      ? options.color.trim()
      : "#1e293b";
  try {
    const spanTree = layout(cleanFormula, {
      displayMode: options.displayMode ?? true,
    });
    const emitted = emitSVG(spanTree, {
      color,
      emPx,
      padEm: 0.16,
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
