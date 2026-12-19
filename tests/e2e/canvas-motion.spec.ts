import { expect, test, type Page } from "@playwright/test";

interface MotionRuntimeSnapshot {
  readonly surfaceId: string;
  readonly runtime: {
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly strokeCount: number;
    readonly dirty: boolean;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    readonly historyPastCount: number;
    readonly viewport: {
      readonly panX: number;
      readonly panY: number;
      readonly zoom: number;
    };
    readonly document: {
      readonly id: string;
      readonly nodes: readonly {
        readonly id: string;
        readonly type: string;
        readonly position: { readonly x: number; readonly y: number };
        readonly style?: { readonly opacity?: number };
        readonly data: Record<string, unknown>;
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly edges: readonly {
        readonly id: string;
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly strokes: readonly {
        readonly id: string;
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly layers: readonly {
        readonly id: string;
        readonly opacity: number;
        readonly visible: boolean;
      }[];
      readonly timeline?: {
        readonly fps: number;
        readonly durationMs: number;
        readonly loop?: boolean;
        readonly tracks: readonly {
          readonly id: string;
          readonly target: { readonly kind: string; readonly id?: string };
          readonly property: string;
          readonly keyframes: readonly {
            readonly id: string;
            readonly timeMs: number;
            readonly value: string | number | boolean;
            readonly easing?: { readonly type: string };
          }[];
        }[];
      };
    };
    readonly renderableDocument: {
      readonly nodes: readonly {
        readonly id: string;
        readonly position: { readonly x: number; readonly y: number };
        readonly style?: { readonly opacity?: number };
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly edges: readonly {
        readonly id: string;
        readonly style?: { readonly opacity?: number };
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly strokes: readonly {
        readonly id: string;
        readonly opacity: number;
        readonly width: number;
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly layers: readonly {
        readonly id: string;
        readonly opacity: number;
        readonly visible: boolean;
      }[];
    };
    readonly motion: {
      readonly timeMs: number;
      readonly frame: number;
      readonly fps: number;
      readonly durationMs: number;
      readonly loop: boolean;
    } | null;
  } | null;
  readonly canvas: {
    readonly renderRequests: number;
    readonly layerIds: readonly string[];
  } | null;
  readonly reducedMotion: boolean;
}

function attachErrorTracker(page: Page): {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
} {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

async function getSnapshot(page: Page): Promise<MotionRuntimeSnapshot> {
  return page.evaluate(() => {
    const registry = (
      window as unknown as {
        __kveriaCanvasPanelTestRegistry?: {
          get?: (key: string) => { getSnapshot?: () => unknown } | undefined;
        };
      }
    ).__kveriaCanvasPanelTestRegistry;
    const snapshot = registry?.get?.("motion-surface")?.getSnapshot?.();
    if (snapshot === undefined) {
      throw new Error("Missing Canvas test hooks for motion-surface");
    }
    return snapshot as unknown as MotionRuntimeSnapshot;
  });
}

async function getFixtureDocument(
  page: Page,
): Promise<NonNullable<MotionRuntimeSnapshot["runtime"]>> {
  const snapshot = await getSnapshot(page);
  if (snapshot.runtime === null) {
    throw new Error("Missing runtime snapshot");
  }
  return snapshot.runtime;
}

async function setRangeValue(
  page: Page,
  testId: string,
  value: number,
): Promise<void> {
  await page.getByTestId(testId).evaluate((element, nextValue) => {
    const input = element as HTMLInputElement;
    Reflect.set(HTMLInputElement.prototype, "value", String(nextValue), input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function fillNumberAndCommit(
  page: Page,
  testId: string,
  value: string,
): Promise<void> {
  const input = page.getByTestId(testId);
  await input.fill(value);
  await input.press("Enter");
}

test.describe("Canvas motion timeline and generator E2E", () => {
  test.setTimeout(120_000);

  test("initializes timeline, edits settings, adds node keyframes, scrubs, plays, pauses, and undoes/redoes", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/canvas-motion-fixture.html");
    await expect(page.getByTestId("kveria-canvas-timeline-dock")).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-timeline-init")).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-node-node-a")).toBeVisible();

    // Initialize the default timeline. Reduced motion must never autoplay.
    await page.getByTestId("kveria-canvas-timeline-init").click();
    await expect
      .poll(
        async () =>
          (await getFixtureDocument(page)).document.timeline?.durationMs,
      )
      .toBe(5000);
    const runtime = await getFixtureDocument(page);
    expect(runtime.document.timeline).toMatchObject({
      fps: 30,
      durationMs: 5000,
      loop: false,
    });
    expect(
      await page
        .getByTestId("kveria-canvas-timeline-play")
        .getAttribute("aria-label"),
    ).toBe("Play");
    expect(
      await page.getByTestId("kveria-canvas-timeline-time").textContent(),
    ).toContain("0.00s");
    expect((await getSnapshot(page)).reducedMotion).toBe(true);

    // Edit duration/fps/loop through timeline/replace.
    await fillNumberAndCommit(page, "kveria-canvas-timeline-duration", "2000");
    await expect
      .poll(
        async () =>
          (await getFixtureDocument(page)).document.timeline?.durationMs,
      )
      .toBe(2000);
    await fillNumberAndCommit(page, "kveria-canvas-timeline-fps", "24");
    await expect
      .poll(async () => (await getFixtureDocument(page)).document.timeline?.fps)
      .toBe(24);
    await fillNumberAndCommit(page, "kveria-canvas-timeline-fps", "30");
    await expect
      .poll(async () => (await getFixtureDocument(page)).document.timeline?.fps)
      .toBe(30);
    const loopCheckbox = page.getByTestId("kveria-canvas-timeline-loop");
    await loopCheckbox.check();
    await expect
      .poll(
        async () => (await getFixtureDocument(page)).document.timeline?.loop,
      )
      .toBe(true);
    await loopCheckbox.uncheck();
    await expect
      .poll(
        async () => (await getFixtureDocument(page)).document.timeline?.loop,
      )
      .toBe(false);

    // Select node-a and add keyframes at playhead (add + update at 1000ms).
    await page.getByTestId("kveria-canvas-node-node-a").click();
    await expect
      .poll(async () =>
        page.getByTestId("kveria-canvas-timeline-target-id").inputValue(),
      )
      .toBe("node-a");
    await page
      .getByTestId("kveria-canvas-timeline-property")
      .selectOption("opacity");
    await page.getByTestId("kveria-canvas-timeline-value").fill("0.2");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await expect
      .poll(
        async () =>
          (await getFixtureDocument(page)).document.timeline?.tracks.length,
      )
      .toBe(1);
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 1000);
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-time-ms"),
      )
      .toBe("1000");
    expect(
      await page.getByTestId("kveria-canvas-timeline-time").textContent(),
    ).toContain("1.00s");
    expect(
      await page
        .getByTestId("kveria-canvas-timeline-time")
        .getAttribute("data-frame"),
    ).toBe("30");
    await page.getByTestId("kveria-canvas-timeline-value").fill("1");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await expect
      .poll(async () => {
        const track = (await getFixtureDocument(page)).document.timeline
          ?.tracks[0];
        return track?.keyframes.length;
      })
      .toBe(2);
    const track = (await getFixtureDocument(page)).document.timeline?.tracks[0];
    expect(track?.target).toEqual({ kind: "node", id: "node-a" });
    expect(track?.property).toBe("opacity");
    expect(track?.keyframes.map((item) => [item.timeMs, item.value])).toEqual([
      [0, 0.2],
      [1000, 1],
    ]);
    expect(new Set(track?.keyframes.map((item) => item.id)).size).toBe(2);

    // Scrub to midpoint: derived frame interpolates opacity without touching canonical doc.
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-time-ms"),
      )
      .toBe("500");
    await expect
      .poll(async () => (await getSnapshot(page)).runtime?.motion?.timeMs)
      .toBe(500);
    let snapshot = await getSnapshot(page);
    expect(snapshot.runtime?.motion?.frame).toBe(15);
    const derivedOpacity = snapshot.runtime?.renderableDocument.nodes.find(
      (node) => node.id === "node-a",
    )?.style?.opacity;
    expect(derivedOpacity).toBeCloseTo(0.6, 3);
    const canonicalOpacity = snapshot.runtime?.document.nodes.find(
      (node) => node.id === "node-a",
    )?.style?.opacity;
    expect(canonicalOpacity).toBe(1);
    await expect
      .poll(async () =>
        Number(
          await page
            .getByTestId("kveria-canvas-node-node-a")
            .getAttribute("data-motion-opacity"),
        ),
      )
      .toBeCloseTo(0.6, 2);

    // Playback/scrub must not add history or mutate canonical document/dirty state.
    const historyBeforePlayback = snapshot.runtime?.historyPastCount ?? 0;
    const dirtyBeforePlayback = snapshot.runtime?.dirty;
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-time-ms"),
      )
      .toBe("0");
    await page.getByTestId("kveria-canvas-timeline-play").click();
    await expect
      .poll(async () =>
        Number(
          await page
            .getByTestId("kveria-canvas-timeline-time")
            .getAttribute("data-time-ms"),
        ),
      )
      .toBeGreaterThan(0);
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-play")
          .getAttribute("aria-label"),
      )
      .toBe("Pause");
    await page.getByTestId("kveria-canvas-timeline-play").click();
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-play")
          .getAttribute("aria-label"),
      )
      .toBe("Play");
    const pausedAt = Number(
      await page
        .getByTestId("kveria-canvas-timeline-time")
        .getAttribute("data-time-ms"),
    );
    await page.waitForTimeout(120);
    expect(
      Number(
        await page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-time-ms"),
      ),
    ).toBe(pausedAt);
    snapshot = await getSnapshot(page);
    expect(snapshot.runtime?.historyPastCount).toBe(historyBeforePlayback);
    expect(snapshot.runtime?.dirty).toBe(dirtyBeforePlayback);
    expect(
      snapshot.runtime?.document.timeline?.tracks[0]?.keyframes,
    ).toHaveLength(2);

    // Frame stepping pauses and seeks by one frame.
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-frame"),
      )
      .toBe("0");
    await page.getByTestId("kveria-canvas-timeline-step-forward").click();
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-frame"),
      )
      .toBe("1");
    await page.getByTestId("kveria-canvas-timeline-step-back").click();
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-timeline-time")
          .getAttribute("data-frame"),
      )
      .toBe("0");

    // Undo/redo keyframe edits.
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(async () => {
        const currentTrack = (await getFixtureDocument(page)).document.timeline
          ?.tracks[0];
        return currentTrack?.keyframes.length;
      })
      .toBe(1);
    await page.getByTestId("kveria-canvas-redo").click();
    await expect
      .poll(async () => {
        const currentTrack = (await getFixtureDocument(page)).document.timeline
          ?.tracks[0];
        return currentTrack?.keyframes.length;
      })
      .toBe(2);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("renders edge drawProgress, Ink stroke drawProgress and layer opacity previews", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-motion-fixture.html");
    await page.getByTestId("kveria-canvas-timeline-init").click();
    await expect
      .poll(
        async () =>
          (await getFixtureDocument(page)).document.timeline?.durationMs,
      )
      .toBe(5000);
    await fillNumberAndCommit(page, "kveria-canvas-timeline-duration", "1000");

    // Edge drawProgress track.
    await page
      .getByTestId("kveria-canvas-timeline-target-kind")
      .selectOption("edge");
    await page
      .getByTestId("kveria-canvas-timeline-target-id")
      .selectOption("edge-ab");
    await page
      .getByTestId("kveria-canvas-timeline-property")
      .selectOption("drawProgress");
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await page.getByTestId("kveria-canvas-timeline-value").fill("0");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 1000);
    await page.getByTestId("kveria-canvas-timeline-value").fill("1");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);

    await expect
      .poll(async () => {
        const edge = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.edges.find(
          (item) => item.id === "edge-ab",
        );
        const frame = edge?.extensions?.["kveria.motionFrame"] as
          { readonly drawProgress?: number } | undefined;
        return frame?.drawProgress ?? -1;
      })
      .toBeCloseTo(0.5, 3);
    const edgePath = page.locator('[data-edge-id="edge-ab"]');
    await expect(edgePath).toHaveAttribute("data-draw-progress", "0.5");
    await expect(edgePath).toHaveAttribute("pathLength", "1");
    expect(
      await edgePath.evaluate(
        (el) => (el as SVGPathElement).style.strokeDasharray,
      ),
    ).toContain("0.5");

    // Ink stroke drawProgress track.
    await page
      .getByTestId("kveria-canvas-timeline-target-kind")
      .selectOption("stroke");
    await page
      .getByTestId("kveria-canvas-timeline-target-id")
      .selectOption("stroke-1");
    await page
      .getByTestId("kveria-canvas-timeline-property")
      .selectOption("drawProgress");
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await page.getByTestId("kveria-canvas-timeline-value").fill("0");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 1000);
    await page.getByTestId("kveria-canvas-timeline-value").fill("1");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    const renderRequestsBefore =
      (await getSnapshot(page)).canvas?.renderRequests ?? 0;
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);
    await expect
      .poll(async () => {
        const stroke = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.strokes.find(
          (item) => item.id === "stroke-1",
        );
        const frame = stroke?.extensions?.["kveria.motionFrame"] as
          { readonly drawProgress?: number } | undefined;
        return frame?.drawProgress ?? -1;
      })
      .toBeCloseTo(0.5, 3);
    const canonicalStroke = (
      await getFixtureDocument(page)
    ).document.strokes.find((item) => item.id === "stroke-1");
    expect(canonicalStroke?.extensions?.["kveria.motionFrame"]).toBeUndefined();
    await expect
      .poll(async () => (await getSnapshot(page)).canvas?.renderRequests ?? 0)
      .toBeGreaterThan(renderRequestsBefore);

    // Layer opacity preview applies to derived nodes/edges and Ink.
    await page
      .getByTestId("kveria-canvas-timeline-target-kind")
      .selectOption("layer");
    await page
      .getByTestId("kveria-canvas-timeline-target-id")
      .selectOption("layer-default");
    await page
      .getByTestId("kveria-canvas-timeline-property")
      .selectOption("opacity");
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await page.getByTestId("kveria-canvas-timeline-value").fill("1");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 1000);
    await page.getByTestId("kveria-canvas-timeline-value").fill("0.5");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);
    await expect
      .poll(async () => {
        const layer = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.layers.find(
          (item) => item.id === "layer-default",
        );
        return layer?.opacity ?? -1;
      })
      .toBeCloseTo(0.75, 3);
    await expect
      .poll(async () =>
        Number(
          await page
            .getByTestId("kveria-canvas-node-node-a")
            .getAttribute("data-motion-opacity"),
        ),
      )
      .toBeCloseTo(0.75, 2);

    // Camera track previews on the runtime viewport without loop errors.
    await page
      .getByTestId("kveria-canvas-timeline-target-kind")
      .selectOption("camera");
    await page
      .getByTestId("kveria-canvas-timeline-property")
      .selectOption("zoom");
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await page.getByTestId("kveria-canvas-timeline-value").fill("1");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 1000);
    await page.getByTestId("kveria-canvas-timeline-value").fill("2");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);
    await expect
      .poll(async () => (await getFixtureDocument(page)).viewport.zoom)
      .toBeCloseTo(1.5, 2);
    await expect
      .poll(async () =>
        (
          await page.getByTestId("kveria-canvas-zoom-indicator").textContent()
        )?.trim(),
      )
      .toBe("150%");

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("renders live generator nodes read-only, bakes, clears, and fails closed for plugin generators", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-motion-fixture.html");
    await page.getByTestId("kveria-canvas-add-generator").click();
    await expect
      .poll(async () =>
        (await getFixtureDocument(page)).document.nodes.some(
          (node) => node.type === "generator",
        ),
      )
      .toBe(true);
    const runtimeAfterAdd = await getFixtureDocument(page);
    const generatorNode = runtimeAfterAdd.document.nodes.find(
      (node) => node.type === "generator",
    );
    if (generatorNode === undefined) {
      throw new Error("Expected generator node");
    }
    expect(runtimeAfterAdd.document.timeline?.durationMs).toBe(5000);
    await expect(
      page.getByTestId("kveria-canvas-generator-inspector"),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-generator-title"),
    ).toContainText("Generator");
    await expect(
      page.getByTestId("kveria-canvas-generator-engine"),
    ).toContainText("dsl");

    // Live DSL output renders at the playhead and is read-only until baked.
    const program =
      'emit.node({ id: "dot", x: 500 + sin(timeMs / 100) * 30, y: 260, width: 140, height: 90, title: "Live Dot", text: "Hello" });';
    await page.getByTestId("kveria-canvas-generator-program").fill(program);
    await page.getByTestId("kveria-canvas-generator-program").blur();
    const liveId = `${generatorNode.id}:dot`;
    await expect(
      page.getByTestId(`kveria-canvas-node-${liveId}`),
    ).toBeVisible();
    await expect(
      page.getByTestId(`kveria-canvas-generated-${liveId}`),
    ).toBeVisible();
    const liveCard = page.getByTestId(`kveria-canvas-node-${liveId}`);
    await expect(liveCard).toHaveAttribute("data-generated-live", "true");
    await expect(liveCard).toHaveAttribute("data-node-readonly", "true");
    const snapshot = await getSnapshot(page);
    expect(
      snapshot.runtime?.document.nodes.some((node) => node.id === liveId),
    ).toBe(false);
    const liveAtZero = snapshot.runtime?.renderableDocument.nodes.find(
      (node) => node.id === liveId,
    );
    expect(liveAtZero).toBeDefined();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);
    await expect
      .poll(async () => {
        const live = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.nodes.find((node) => node.id === liveId);
        return live?.position.x ?? 0;
      })
      .not.toBe(liveAtZero?.position.x);

    // Attempting to drag a live generated node must not mutate the canonical doc.
    const liveBox = await liveCard.boundingBox();
    if (liveBox !== null) {
      await page.mouse.move(
        liveBox.x + liveBox.width / 2,
        liveBox.y + liveBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        liveBox.x + liveBox.width / 2 + 60,
        liveBox.y + liveBox.height / 2 + 40,
        { steps: 4 },
      );
      await page.mouse.up();
    }
    expect(
      (await getFixtureDocument(page)).document.nodes.some(
        (node) => node.id === liveId,
      ),
    ).toBe(false);

    // Run & Bake persists generated nodes with baked provenance and switches mode.
    await page.getByTestId("kveria-canvas-generator-bake").click();
    await expect
      .poll(async () => {
        const doc = (await getFixtureDocument(page)).document;
        const baked = doc.nodes.find((node) => node.id === liveId);
        const provenance = baked?.extensions?.["kveria.generated"] as
          { readonly mode?: string } | undefined;
        return provenance?.mode;
      })
      .toBe("bake");
    const bakedRuntime = await getFixtureDocument(page);
    expect(
      bakedRuntime.document.nodes.find((node) => node.id === generatorNode.id)
        ?.data.mode,
    ).toBe("bake");
    await expect(
      page.getByTestId(`kveria-canvas-node-${liveId}`),
    ).toHaveAttribute("data-generated-baked", "true");
    await expect(
      page.getByTestId(`kveria-canvas-node-${liveId}`),
    ).toHaveAttribute("data-node-readonly", "false");
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toContainText("Baked");
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toHaveAttribute("data-status-kind", "success");

    // Clear Output removes generated nodes while keeping the generator node.
    await page.getByTestId("kveria-canvas-generator-clear").click();
    await expect
      .poll(async () =>
        (await getFixtureDocument(page)).document.nodes.some(
          (node) => node.id === liveId,
        ),
      )
      .toBe(false);
    expect(
      (await getFixtureDocument(page)).document.nodes.some(
        (node) => node.id === generatorNode.id,
      ),
    ).toBe(true);
    await expect(page.getByTestId(`kveria-canvas-node-${liveId}`)).toHaveCount(
      0,
    );
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toContainText("cleared");

    // Plugin engine displays descriptor/config summary and fails closed without a host.
    await page.evaluate(() => {
      const fixture = (
        window as unknown as {
          __kveriaCanvasMotionFixture?: {
            loadPluginGeneratorDocument?: () => void;
          };
        }
      ).__kveriaCanvasMotionFixture;
      fixture?.loadPluginGeneratorDocument?.();
    });
    const pluginCard = page.getByTestId("kveria-canvas-node-plugin-gen");
    await expect(pluginCard).toBeVisible();
    await pluginCard.click();
    await expect(
      page.getByTestId("kveria-canvas-generator-plugin-info"),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-generator-plugin-info"),
    ).toContainText("com.example.motion");
    await expect(
      page.getByTestId("kveria-canvas-generator-plugin-info"),
    ).toContainText("count");
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toContainText("Plugin motion host is unavailable");
    await page.getByTestId("kveria-canvas-generator-bake").click();
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toHaveAttribute("data-status-kind", "error");
    expect((await getFixtureDocument(page)).document.nodes).toHaveLength(1);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("runs sandboxed plugin generator nodes live, edits schema fields, bakes/clears, and fails closed", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-motion-fixture.html");
    await page.evaluate(() => {
      const fixture = (
        window as unknown as {
          __kveriaCanvasMotionFixture?: {
            setMotionHostMode?: (
              mode: "ok" | "deny" | "invalid" | "stale" | null,
            ) => void;
            loadPluginGeneratorDocument?: () => void;
          };
        }
      ).__kveriaCanvasMotionFixture;
      fixture?.setMotionHostMode?.("ok");
      fixture?.loadPluginGeneratorDocument?.();
    });
    await expect(
      page.getByTestId("kveria-canvas-node-plugin-gen"),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (await getSnapshot(page)).runtime?.renderableDocument.nodes.filter(
            (node) => node.id.startsWith("plugin-gen:p"),
          ).length ?? 0,
      )
      .toBe(4);
    const live = page.getByTestId("kveria-canvas-node-plugin-gen:p1");
    await expect(live).toBeVisible();
    await expect(live).toHaveAttribute("data-generated-live", "true");
    await expect(live).toHaveAttribute("data-node-readonly", "true");

    await page.getByTestId("kveria-canvas-node-plugin-gen").click();
    await expect(
      page.getByTestId("kveria-canvas-generator-plugin-resolved"),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-generator-plugin-label"),
    ).toHaveText("Particles");
    await expect(
      page.getByTestId("kveria-canvas-generator-plugin-fields"),
    ).toContainText("Count");
    const countField = page.getByTestId("kveria-canvas-generator-field-count");
    await expect(countField).toHaveValue("4");
    await countField.fill("2");
    await countField.blur();
    await expect
      .poll(async () => {
        const doc = (await getFixtureDocument(page)).document;
        return doc.nodes.find((node) => node.id === "plugin-gen")?.data.config;
      })
      .toMatchObject({ count: 2 });
    await expect
      .poll(
        async () =>
          (await getSnapshot(page)).runtime?.renderableDocument.nodes.filter(
            (node) => node.id.startsWith("plugin-gen:p"),
          ).length ?? 0,
      )
      .toBe(2);
    const labelField = page.getByTestId("kveria-canvas-generator-field-label");
    await labelField.fill("Spark");
    await labelField.blur();
    await expect
      .poll(async () => {
        const nodes = (await getSnapshot(page)).runtime?.renderableDocument
          .nodes;
        const node = nodes?.find((item) => item.id === "plugin-gen:p1") as
          { readonly data?: { readonly title?: string } } | undefined;
        return node?.data?.title;
      })
      .toBe("Spark 1");

    // Timeline scrubbing updates live plugin generator output deterministically.
    await page.getByTestId("kveria-canvas-timeline-init").click();
    const beforeSnap = await getSnapshot(page);
    const beforeX =
      beforeSnap.runtime?.renderableDocument.nodes.find(
        (node) => node.id === "plugin-gen:p1",
      )?.position.x ?? 0;
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 500);
    await expect
      .poll(async () => {
        const snap = await getSnapshot(page);
        return (
          snap.runtime?.renderableDocument.nodes.find(
            (node) => node.id === "plugin-gen:p1",
          )?.position.x ?? 0
        );
      })
      .not.toBe(beforeX);

    await page.getByTestId("kveria-canvas-generator-bake").click();
    await expect
      .poll(async () => {
        const doc = (await getFixtureDocument(page)).document;
        const baked = doc.nodes.find((node) => node.id === "plugin-gen:p1");
        const provenance = baked?.extensions?.["kveria.generated"] as
          { readonly engine?: string; readonly mode?: string } | undefined;
        return `${provenance?.engine}:${provenance?.mode}`;
      })
      .toBe("plugin:bake");
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toHaveAttribute("data-status-kind", "success");
    await page.getByTestId("kveria-canvas-generator-clear").click();
    await expect
      .poll(async () =>
        (await getFixtureDocument(page)).document.nodes.some(
          (node) => node.id === "plugin-gen:p1",
        ),
      )
      .toBe(false);

    // Denied / invalid plugin responses fail closed into generator diagnostics.
    await page.evaluate(() => {
      const fixture = (
        window as unknown as {
          __kveriaCanvasMotionFixture?: {
            setMotionHostMode?: (
              mode: "ok" | "deny" | "invalid" | "stale" | null,
            ) => void;
          };
        }
      ).__kveriaCanvasMotionFixture;
      fixture?.setMotionHostMode?.("deny");
    });
    await page.getByTestId("kveria-canvas-generator-mode").selectOption("live");
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-generator-status")
          .getAttribute("data-status-kind"),
      )
      .toBe("error");
    await expect(
      page.getByTestId("kveria-canvas-generator-status"),
    ).toContainText("Plugin motion node invocation failed");
    await expect(
      page.getByTestId("kveria-canvas-node-plugin-gen:p1"),
    ).toHaveCount(0);

    await page.evaluate(() => {
      const fixture = (
        window as unknown as {
          __kveriaCanvasMotionFixture?: {
            setMotionHostMode?: (
              mode: "ok" | "deny" | "invalid" | "stale" | null,
            ) => void;
          };
        }
      ).__kveriaCanvasMotionFixture;
      fixture?.setMotionHostMode?.("invalid");
    });
    await expect
      .poll(async () =>
        page
          .getByTestId("kveria-canvas-generator-status")
          .getAttribute("data-status-kind"),
      )
      .toBe("error");
    await expect(
      page.getByTestId("kveria-canvas-node-plugin-gen:p1"),
    ).toHaveCount(0);

    // Stale in-flight response ignored after config change; newer output wins.
    await page.evaluate(() => {
      const fixture = (
        window as unknown as {
          __kveriaCanvasMotionFixture?: {
            setMotionHostMode?: (
              mode: "ok" | "deny" | "invalid" | "stale" | null,
            ) => void;
            loadPluginGeneratorDocument?: () => void;
          };
        }
      ).__kveriaCanvasMotionFixture;
      fixture?.setMotionHostMode?.("stale");
      fixture?.loadPluginGeneratorDocument?.();
    });
    await expect(
      page.getByTestId("kveria-canvas-generator-field-count"),
    ).toBeVisible();
    const staleCount = page.getByTestId("kveria-canvas-generator-field-count");
    await staleCount.fill("3");
    await staleCount.blur();
    await expect
      .poll(
        async () => {
          const nodes = (await getSnapshot(page)).runtime?.renderableDocument
            .nodes;
          const node = nodes?.find((item) => item.id === "plugin-gen:p1") as
            { readonly data?: { readonly title?: string } } | undefined;
          return node?.data?.title;
        },
        { timeout: 5000 },
      )
      .toBe("Particle 1");
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("exports animated SVG from the export dialog using timeline motion options and previews warnings", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-motion-fixture.html");
    await expect(page.getByTestId("kveria-canvas-timeline-init")).toBeVisible();
    await page.getByTestId("kveria-canvas-timeline-init").click();
    await fillNumberAndCommit(page, "kveria-canvas-timeline-duration", "1000");
    await fillNumberAndCommit(page, "kveria-canvas-timeline-fps", "10");
    await expect
      .poll(async () => {
        const timeline = (await getFixtureDocument(page)).document.timeline;
        return timeline !== undefined
          ? `${timeline.durationMs}:${timeline.fps}`
          : "";
      })
      .toBe("1000:10");

    // Add a rotation track so animated frames visibly differ over time.
    await page
      .getByTestId("kveria-canvas-timeline-target-kind")
      .selectOption("node");
    await page
      .getByTestId("kveria-canvas-timeline-target-id")
      .selectOption("node-a");
    await page
      .getByTestId("kveria-canvas-timeline-property")
      .selectOption("rotation");
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await page.getByTestId("kveria-canvas-timeline-value").fill("0");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 1000);
    await page.getByTestId("kveria-canvas-timeline-value").fill("90");
    await page.getByTestId("kveria-canvas-timeline-keyframe-add").click();
    await expect
      .poll(async () =>
        (await getFixtureDocument(page)).document.timeline?.tracks.some(
          (track) =>
            track.target.id === "node-a" && track.property === "rotation",
        ),
      )
      .toBe(true);

    await page.getByTestId("kveria-canvas-export").click();
    const dialog = page.getByTestId("kveria-canvas-export-dialog");
    await expect(dialog).toBeVisible();
    await page
      .getByTestId("kveria-canvas-export-format")
      .selectOption("animated-svg");
    await expect(page.getByTestId("kveria-canvas-export-theme")).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-export-time")).toHaveCount(0);
    await expect(
      page.getByTestId("kveria-canvas-export-frame-rate"),
    ).toHaveValue("10");
    await expect(page.getByTestId("kveria-canvas-export-duration")).toHaveValue(
      "1",
    );
    await page
      .getByTestId("kveria-canvas-export-file-name")
      .fill("motion-export");
    await expect
      .poll(
        async () =>
          (await page
            .getByTestId("kveria-canvas-export-summary")
            .textContent()) ?? "",
      )
      .toContain("animated-svg");
    await expect(
      page.getByTestId("kveria-canvas-export-preview-error"),
    ).toHaveCount(0);
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();

    const exported = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaCanvasMotionExports");
      if (raw === null) {
        return null;
      }
      const parsed = JSON.parse(raw) as Record<
        string,
        {
          readonly format: string;
          readonly fileName: string;
          readonly encoding: string;
          readonly content: string;
        }
      >;
      return parsed["motion-export.svg"] ?? null;
    });
    expect(exported).not.toBeNull();
    expect(exported?.format).toBe("animated-svg");
    expect(exported?.fileName).toBe("motion-export.svg");
    expect(exported?.encoding).toBe("utf8");
    const svg = exported?.content ?? "";
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('data-export-animated="true"');
    expect(svg).toContain('data-export-frames="10"');
    expect(svg).toContain('data-export-fps="10"');
    expect(svg).toContain('data-export-loop="false"');
    expect(svg).toContain("@keyframes kveria-frame");
    expect(svg).toContain("rotate(");
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\bhref\s*=/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);

    // Video format exposes motion options and either previews or fails closed.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("kveria-canvas-export-format").selectOption("video");
    await expect(page.getByTestId("kveria-canvas-export-scale")).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-export-frame-rate"),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-export-duration"),
    ).toBeVisible();
    await page.getByTestId("kveria-canvas-export-cancel").click();
    await expect(dialog).not.toBeVisible();

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
