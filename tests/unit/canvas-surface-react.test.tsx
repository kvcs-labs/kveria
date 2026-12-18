import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasSurface } from "../../packages/canvas-surface/src/index.ts";

describe("CanvasSurface React wrapper", () => {
  test("renders SSR-safe markup with exactly one canvas and stable attributes", () => {
    const html = renderToStaticMarkup(
      <CanvasSurface
        id="graph-surface"
        className="graph-surface"
        style={{ height: "320px" }}
        testId="vault-graph-surface"
        ariaLabel="Vault graph"
        canvasRole="application"
      />,
    );
    expect(html).toContain("data-kveria-canvas-surface");
    expect(html).toContain('data-kveria-surface-id="graph-surface"');
    expect(html).toContain('data-testid="vault-graph-surface"');
    expect(html).toContain('class="graph-surface"');
    expect(html).toContain("height:320px");
    expect(html).toContain('aria-label="Vault graph"');
    expect(html).toContain('role="application"');
    expect(html.match(/<canvas/g)?.length).toBe(1);
    expect(html).toContain("data-kveria-canvas");
  });

  test("generates a stable fallback surface id and allows overlay children", () => {
    const html = renderToStaticMarkup(
      <CanvasSurface>
        <span data-testid="overlay-child">Overlay</span>
      </CanvasSurface>,
    );
    expect(html).toMatch(/data-kveria-surface-id="canvas-surface-[^"]+"/);
    expect(html.match(/<canvas/g)?.length).toBe(1);
    expect(html).toContain('data-testid="overlay-child"');
    expect(html).toContain("Overlay");
  });
});
