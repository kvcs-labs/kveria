import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_PRESSURE_CURVE_PRESETS,
  CanvasPanel,
  CanvasRuntime,
  applyPressureCurve,
  assertValidCanvasDocument,
  buildCanvasStylusExtension,
  clampPressureCurve,
  createEmptyCanvasDocument,
  extractStylusSample,
  getCanvasTranslations,
  isPenEraserPointer,
  isTempPanPointer,
  readCanvasStylusTelemetry,
  readPredictedPointerEvents,
} from "../../packages/canvas/src/index.ts";

describe("Stylus pressure curve and barrel button mapping", () => {
  test("clamps pressure curve config and shapes raw pressure deterministically", () => {
    expect(
      clampPressureCurve({ gamma: 0.01, minPressure: -1, maxPressure: 5 }),
    ).toEqual({
      gamma: 0.3,
      minPressure: 0,
      maxPressure: 1,
    });
    expect(
      clampPressureCurve({ gamma: 10, minPressure: 0.85, maxPressure: 0.5 }),
    ).toEqual({
      gamma: 3,
      minPressure: 0.85,
      maxPressure: 0.9,
    });

    expect(
      applyPressureCurve(0.25, CANVAS_PRESSURE_CURVE_PRESETS.linear),
    ).toBeCloseTo(0.25, 3);
    const soft = applyPressureCurve(0.25, CANVAS_PRESSURE_CURVE_PRESETS.soft);
    const firm = applyPressureCurve(0.25, CANVAS_PRESSURE_CURVE_PRESETS.firm);
    expect(soft).toBeGreaterThan(0.25);
    expect(firm).toBeLessThan(0.25);
    expect(
      applyPressureCurve(0, CANVAS_PRESSURE_CURVE_PRESETS.soft),
    ).toBeCloseTo(0.05, 3);
    expect(
      applyPressureCurve(1.4, CANVAS_PRESSURE_CURVE_PRESETS.firm),
    ).toBeCloseTo(1, 3);
  });

  test("routes secondary barrel button according to configured barrel action", () => {
    // Hardware tail eraser always erases regardless of barrel mapping.
    expect(isPenEraserPointer({ pointerType: "pen", button: 5 }, "none")).toBe(
      true,
    );
    expect(
      isPenEraserPointer({ pointerType: "pen", button: 0, buttons: 32 }, "pan"),
    ).toBe(true);

    // Secondary barrel button (button 2) follows barrelAction.
    expect(
      isTempPanPointer({ pointerType: "pen", button: 2 }, false, "pan"),
    ).toBe(true);
    expect(isPenEraserPointer({ pointerType: "pen", button: 2 }, "pan")).toBe(
      false,
    );

    expect(
      isTempPanPointer({ pointerType: "pen", button: 2 }, false, "eraser"),
    ).toBe(false);
    expect(
      isPenEraserPointer({ pointerType: "pen", button: 2 }, "eraser"),
    ).toBe(true);
    expect(
      isPenEraserPointer(
        { pointerType: "pen", button: 0, buttons: 2 },
        "eraser",
      ),
    ).toBe(true);

    expect(
      isTempPanPointer({ pointerType: "pen", button: 2 }, false, "none"),
    ).toBe(false);
    expect(isPenEraserPointer({ pointerType: "pen", button: 2 }, "none")).toBe(
      false,
    );
  });
});

describe("Stylus tilt/twist telemetry and predicted pointer events", () => {
  test("extracts, downsamples, validates, and reads kveria.stylus telemetry", () => {
    expect(
      extractStylusSample({ pointerType: "mouse", tiltX: 30, tiltY: 15 }),
    ).toBeNull();
    expect(
      extractStylusSample({
        pointerType: "pen",
        tiltX: 120,
        tiltY: -95,
        twist: 400,
      }),
    ).toEqual({ tiltX: 90, tiltY: -90, twist: 359 });

    // All-zero orientation returns null for zero overhead.
    expect(
      buildCanvasStylusExtension([
        { tiltX: 0, tiltY: 0, twist: 0 },
        { tiltX: 0, tiltY: 0, twist: 0 },
      ]),
    ).toBeNull();

    // Large capture downsamples cleanly within maxSamples and preserves endpoints.
    const many = Array.from({ length: 1200 }, (_, i) => ({
      tiltX: i === 0 ? 10 : i === 1199 ? 45 : 20,
      tiltY: -15,
      twist: i % 360,
    }));
    const telemetry = buildCanvasStylusExtension(many, 64);
    expect(telemetry).not.toBeNull();
    expect(telemetry!.samples.length).toBe(64);
    expect(telemetry!.samples[0]?.[0]).toBe(10);
    expect(telemetry!.samples[63]?.[0]).toBe(45);
    expect(telemetry!.maxTiltDeg).toBeCloseTo(Math.hypot(45, -15), 1);

    // Validated through canonical .kvcanvas document validator.
    const doc = {
      ...createEmptyCanvasDocument({ id: "stylus-telemetry" }),
      strokes: [
        {
          id: "stroke-tilt",
          layerId: CANVAS_DEFAULT_LAYER_IDS.default,
          tool: "pen" as const,
          points: [
            [0, 0, 0.3],
            [20, 10, 0.6],
          ] as const,
          color: "#111827",
          width: 3,
          opacity: 1,
          extensions: {
            "kveria.stylus": {
              maxTiltDeg: telemetry!.maxTiltDeg,
              samples: telemetry!.samples,
            },
          },
        },
      ],
    };
    expect(() => assertValidCanvasDocument(doc)).not.toThrow();
    expect(readCanvasStylusTelemetry(doc.strokes[0]!.extensions)).toEqual(
      telemetry,
    );
    expect(readCanvasStylusTelemetry({ "kveria.stylus": "bad" })).toBeNull();
    expect(
      readCanvasStylusTelemetry({
        "kveria.stylus": { maxTiltDeg: 10, samples: [[1, 2]] },
      }),
    ).toBeNull();
  });

  test("reads predicted pointer events safely and caps count", () => {
    const mockEvent = {
      getPredictedEvents: () =>
        Array.from({ length: 12 }, (_, i) => ({ clientX: i, clientY: i })),
    } as unknown as PointerEvent & {
      readonly getPredictedEvents: () => readonly PointerEvent[];
    };
    expect(readPredictedPointerEvents(mockEvent, 4).length).toBe(4);
    expect(readPredictedPointerEvents({} as unknown as PointerEvent)).toEqual(
      [],
    );
    expect(
      readPredictedPointerEvents({
        getPredictedEvents: () => {
          throw new Error("unsupported");
        },
      } as unknown as PointerEvent),
    ).toEqual([]);
  });

  test("tracks external draft renderer ownership on CanvasRuntime", () => {
    const runtime = new CanvasRuntime({
      document: createEmptyCanvasDocument({ id: "external-draft" }),
    });
    expect(runtime.hasExternalDraftRenderer()).toBe(false);
    runtime.setExternalDraftRenderer(true);
    expect(runtime.hasExternalDraftRenderer()).toBe(true);
    runtime.dispose();
    expect(runtime.hasExternalDraftRenderer()).toBe(false);
  });

  test("renders draft canvas layer and stylus settings toggle in Pen mode", () => {
    const doc = createEmptyCanvasDocument({ id: "stylus-settings-panel" });
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        defaultToolMode: "pen",
        defaultPressureCurve: CANVAS_PRESSURE_CURVE_PRESETS.soft,
        defaultStylusBarrelAction: "eraser",
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-draft-layer"');
    expect(html).toContain('data-barrel-action="eraser"');
    expect(html).toContain('data-pressure-gamma="0.65"');
    expect(html).toContain(
      'data-testid="kveria-canvas-stylus-settings-toggle"',
    );
    expect(html).toContain(
      getCanvasTranslations("en").canvasStylusSettingsLabel,
    );
  });
});
