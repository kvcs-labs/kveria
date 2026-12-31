import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CanvasPanel,
  computePersistedStrokeOutline,
  createEmptyCanvasDocument,
  getCanvasTranslations,
  isInteractiveSpaceControl,
  isPenEraserPointer,
  isTempPanPointer,
  shouldAcceptInkPointer,
} from "../../packages/canvas/src/index.ts";

describe("Canvas stylus input helpers", () => {
  test("detects stylus tail eraser from button 5 or buttons bit 32", () => {
    expect(isPenEraserPointer({ pointerType: "pen", button: 5 })).toBe(true);
    expect(
      isPenEraserPointer({ pointerType: "pen", button: -1, buttons: 32 }),
    ).toBe(true);
    expect(
      isPenEraserPointer({ pointerType: "pen", button: 0, buttons: 32 }),
    ).toBe(true);
    expect(
      isPenEraserPointer({ pointerType: "pen", button: 0, buttons: 1 }),
    ).toBe(false);
    expect(isPenEraserPointer({ pointerType: "mouse", button: 5 })).toBe(false);
    expect(
      isPenEraserPointer({ pointerType: "touch", button: 0, buttons: 32 }),
    ).toBe(false);
  });

  test("classifies temporary pan triggers across mouse, stylus barrel, and Space hold", () => {
    expect(isTempPanPointer({ pointerType: "mouse", button: 1 }, false)).toBe(
      true,
    );
    expect(isTempPanPointer({ pointerType: "pen", button: 1 }, false)).toBe(
      true,
    );
    expect(isTempPanPointer({ pointerType: "pen", button: 2 }, false)).toBe(
      true,
    );
    expect(isTempPanPointer({ pointerType: "mouse", button: 2 }, false)).toBe(
      false,
    );
    expect(isTempPanPointer({ pointerType: "mouse", button: 0 }, true)).toBe(
      true,
    );
    expect(isTempPanPointer({ pointerType: "pen", button: 0 }, true)).toBe(
      true,
    );
    expect(isTempPanPointer({ pointerType: "mouse", button: 0 }, false)).toBe(
      false,
    );
    expect(
      isTempPanPointer({ pointerType: "pen", button: 0, buttons: 32 }, true),
    ).toBe(false);
  });

  test("filters Ink pointers according to pen-only palm rejection mode", () => {
    expect(shouldAcceptInkPointer({ pointerType: "pen" }, false)).toBe(true);
    expect(shouldAcceptInkPointer({ pointerType: "touch" }, false)).toBe(true);
    expect(shouldAcceptInkPointer({ pointerType: "mouse" }, false)).toBe(true);

    expect(shouldAcceptInkPointer({ pointerType: "pen" }, true)).toBe(true);
    expect(shouldAcceptInkPointer({ pointerType: "touch" }, true)).toBe(false);
    expect(shouldAcceptInkPointer({ pointerType: "mouse" }, true)).toBe(false);
    expect(shouldAcceptInkPointer({ pointerType: undefined }, true)).toBe(
      false,
    );
  });

  test("ignores Space-hold panning on editable fields and interactive controls", () => {
    expect(isInteractiveSpaceControl(null)).toBe(false);
    expect(
      isInteractiveSpaceControl({
        tagName: "DIV",
        closest: () => null,
      } as unknown as EventTarget),
    ).toBe(false);
    expect(
      isInteractiveSpaceControl({
        tagName: "INPUT",
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveSpaceControl({
        tagName: "TEXTAREA",
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveSpaceControl({
        tagName: "SELECT",
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveSpaceControl({
        tagName: "DIV",
        isContentEditable: true,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveSpaceControl({
        tagName: "SPAN",
        closest: (selector: string) =>
          selector.includes("button") ? ({} as Element) : null,
      } as unknown as EventTarget),
    ).toBe(true);
  });

  test("renders pen-only toggle, host touch-none, and localized stylus copy", () => {
    const doc = createEmptyCanvasDocument({ id: "stylus-panel" });
    const htmlEn = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        onChange: () => undefined,
      }),
    );
    expect(htmlEn).toContain('data-testid="kveria-canvas-pen-only"');
    expect(htmlEn).toContain('aria-pressed="false"');
    expect(htmlEn).toContain('data-pen-only="false"');
    expect(htmlEn).toContain("touch-none");
    expect(htmlEn).toContain(getCanvasTranslations("en").canvasInkPenOnlyLabel);

    const htmlZh = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "zh-CN",
        defaultPenOnlyInk: true,
        onChange: () => undefined,
      }),
    );
    expect(htmlZh).toContain('data-pen-only="true"');
    expect(htmlZh).toContain(
      'data-testid="kveria-canvas-pen-only" aria-pressed="true"',
    );
    expect(htmlZh).toContain(
      getCanvasTranslations("zh-CN").canvasInkPenOnlyLabel,
    );
  });

  test("computes valid live draft outline with last: false", () => {
    const stroke = {
      tool: "pen" as const,
      width: 6,
      points: [
        [0, 0, 0.25],
        [20, 8, 0.6],
        [48, 12, 0.85],
        [80, 14, 0.7],
      ] as const,
    };
    const draft = computePersistedStrokeOutline(stroke, { last: false });
    const final = computePersistedStrokeOutline(stroke, { last: true });
    expect(draft.outline.length).toBeGreaterThan(4);
    expect(final.outline.length).toBeGreaterThan(4);
    expect(draft.bounds.width).toBeGreaterThan(0);
    expect(draft.bounds.height).toBeGreaterThan(0);
  });
});
