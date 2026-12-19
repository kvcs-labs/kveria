import { expect, test, type Page } from "@playwright/test";

interface ActorsSnapshot {
  readonly runtime: {
    readonly dirty: boolean;
    readonly canUndo: boolean;
    readonly historyPastCount: number;
    readonly viewport: {
      readonly panX: number;
      readonly panY: number;
      readonly zoom: number;
    };
    readonly document: {
      readonly nodes: readonly {
        readonly id: string;
        readonly type: string;
        readonly position: { readonly x: number; readonly y: number };
        readonly data: Record<string, unknown>;
        readonly extensions?: Record<string, unknown>;
      }[];
      readonly extensions?: Record<string, unknown>;
      readonly timeline?: {
        readonly durationMs: number;
        readonly fps: number;
      };
    };
    readonly renderableDocument: {
      readonly nodes: readonly {
        readonly id: string;
        readonly position: { readonly x: number; readonly y: number };
        readonly data: Record<string, unknown>;
        readonly style?: { readonly opacity?: number };
        readonly extensions?: Record<string, unknown>;
      }[];
    };
    readonly motion: {
      readonly timeMs: number;
      readonly frame: number;
    } | null;
  } | null;
  readonly canvas: {
    readonly renderRequests: number;
  } | null;
}

interface ActorsFixtureApi {
  readonly getDocument: () => unknown;
  readonly setMotionHostMode: (mode: "ok" | "deny") => void;
  readonly getPluginStats: () => {
    readonly generatorCalls: number;
    readonly behaviorCalls: number;
  };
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

async function getSnapshot(page: Page): Promise<ActorsSnapshot> {
  return page.evaluate(() => {
    const registry = (
      window as unknown as {
        __kveriaCanvasPanelTestRegistry?: {
          get?: (key: string) => { getSnapshot?: () => unknown } | undefined;
        };
      }
    ).__kveriaCanvasPanelTestRegistry;
    const snapshot = registry?.get?.("actors-surface")?.getSnapshot?.();
    if (snapshot === undefined) {
      throw new Error("Missing Canvas test hooks for actors-surface");
    }
    return snapshot as unknown as ActorsSnapshot;
  });
}

async function getFixtureDocument(page: Page): Promise<{
  readonly nodes: readonly {
    readonly id: string;
    readonly type: string;
    readonly data: Record<string, unknown>;
    readonly extensions?: Record<string, unknown>;
  }[];
}> {
  return page.evaluate(() => {
    const fixture = (
      window as unknown as { __kveriaCanvasActorsFixture?: ActorsFixtureApi }
    ).__kveriaCanvasActorsFixture;
    if (fixture === undefined) {
      throw new Error("Missing actors fixture API");
    }
    return fixture.getDocument() as never;
  });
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

test.describe("Canvas actors/entities E2E", () => {
  test.setTimeout(120_000);

  test("renders declaration controls, dispatches actions, drives effects and replays deterministically", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-actors-fixture.html");
    await expect(
      page.getByTestId("kveria-canvas-node-node-control"),
    ).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-actor-panel")).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-node-node-actor"),
    ).toBeVisible();

    // Actor behavior advances on tick 0 and updates its own runtime position.
    await expect
      .poll(async () => {
        const snapshot = await getSnapshot(page);
        const actor = snapshot.runtime?.renderableDocument.nodes.find(
          (node) => node.id === "node-actor",
        );
        return actor?.position.x;
      })
      .toBe(90);

    // Control hides/shows target via node runtime overrides.
    const hideControl = page.getByTestId(
      "kveria-canvas-node-control-node-control-hide-target",
    );
    await expect(hideControl).toBeVisible();
    await expect(hideControl).toHaveClass(/nodrag/);
    await expect(hideControl).toHaveClass(/nowheel/);
    await expect(hideControl).toHaveClass(/nopan/);
    await hideControl.click();
    await expect
      .poll(async () =>
        page.getByTestId("kveria-canvas-node-node-target").count(),
      )
      .toBe(0);
    await page
      .getByTestId("kveria-canvas-node-control-node-control-show-target")
      .click();
    await expect(
      page.getByTestId("kveria-canvas-node-node-target"),
    ).toBeVisible();

    // Property override on target node.
    await page
      .getByTestId("kveria-canvas-node-control-node-control-dim-target")
      .click();
    await expect
      .poll(async () =>
        Number(
          await page
            .getByTestId("kveria-canvas-node-node-target")
            .getAttribute("data-motion-opacity"),
        ),
      )
      .toBeCloseTo(0.4, 2);

    // Toggle control updates world variable and aria-pressed state.
    const toggle = page.getByTestId(
      "kveria-canvas-node-control-node-control-toggle-light",
    );
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(
        async () =>
          (await page.getByTestId("kveria-canvas-actor-state").textContent()) ??
          "",
      )
      .toContain('"light": true');
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    // World increment and control node collapse.
    await page
      .getByTestId("kveria-canvas-node-control-node-control-increment-score")
      .click();
    await page
      .getByTestId("kveria-canvas-node-control-node-control-increment-score")
      .click();
    await expect
      .poll(
        async () =>
          (await page.getByTestId("kveria-canvas-actor-state").textContent()) ??
          "",
      )
      .toContain('"score": 2');
    await page
      .getByTestId("kveria-canvas-node-control-node-control-collapse-group")
      .click();
    await expect
      .poll(async () => {
        const group = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.nodes.find(
          (node) => node.id === "group-node",
        );
        return group?.data.collapsed;
      })
      .toBe(true);

    // Timeline seek effect updates player time and camera focus changes viewport.
    await page
      .getByTestId("kveria-canvas-node-control-node-control-seek-half")
      .click();
    await expect
      .poll(async () => (await getSnapshot(page)).runtime?.motion?.timeMs)
      .toBe(500);
    await expect
      .poll(async () => {
        const actor = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.nodes.find(
          (node) => node.id === "node-actor",
        );
        return actor?.position.x;
      })
      .toBe(140);
    // At tick 5 (500ms), actor behavior hides node-target.
    await expect
      .poll(async () =>
        page.getByTestId("kveria-canvas-node-node-target").count(),
      )
      .toBe(0);
    await page
      .getByTestId("kveria-canvas-node-control-node-control-show-target")
      .click();
    await expect(
      page.getByTestId("kveria-canvas-node-node-target"),
    ).toBeVisible();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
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
    await page.getByTestId("kveria-canvas-timeline-play").click();
    // Play effect from control resumes playback.
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    await page
      .getByTestId("kveria-canvas-node-control-node-control-play-timeline")
      .click();
    await expect
      .poll(async () =>
        Number(
          await page
            .getByTestId("kveria-canvas-timeline-time")
            .getAttribute("data-time-ms"),
        ),
      )
      .toBeGreaterThan(0);
    await page
      .getByTestId("kveria-canvas-node-control-node-control-seek-half")
      .click();
    await expect
      .poll(async () =>
        Number(
          await page
            .getByTestId("kveria-canvas-timeline-time")
            .getAttribute("data-time-ms"),
        ),
      )
      .toBe(500);

    // Firing event delivered next tick triggers actor event branch.
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 0);
    const opacityBefore = (
      await getSnapshot(page)
    ).runtime?.renderableDocument.nodes.find((node) => node.id === "node-actor")
      ?.style?.opacity;
    expect(opacityBefore).toBe(1);
    await page
      .getByTestId("kveria-canvas-node-control-node-control-emit-ping")
      .click();
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 100);
    await expect
      .poll(
        async () =>
          (await getSnapshot(page)).runtime?.renderableDocument.nodes.find(
            (node) => node.id === "node-actor",
          )?.style?.opacity,
      )
      .toBeCloseTo(0.5, 2);

    // Camera focus effect changes viewport without mutating document.
    const docBeforeCamera = JSON.stringify(
      (await getFixtureDocument(page)).nodes,
    );
    const viewportBefore = (await getSnapshot(page)).runtime?.viewport;
    await page
      .getByTestId("kveria-canvas-node-control-node-control-focus-target")
      .click();
    await expect
      .poll(async () => (await getSnapshot(page)).runtime?.viewport.zoom)
      .not.toBe(viewportBefore?.zoom);
    expect(JSON.stringify((await getFixtureDocument(page)).nodes)).toBe(
      docBeforeCamera,
    );

    // Reset runtime clears action log/state and replays current time deterministically.
    await setRangeValue(page, "kveria-canvas-timeline-scrub", 200);
    const beforeReset = (await getSnapshot(page)).runtime;
    expect(beforeReset?.dirty).toBe(false);
    const historyBefore = beforeReset?.historyPastCount ?? 0;
    await page.getByTestId("kveria-canvas-actor-reset").click();
    await expect
      .poll(
        async () =>
          (await page.getByTestId("kveria-canvas-actor-state").textContent()) ??
          "",
      )
      .toContain('"actionLogCount": 0');
    expect((await getSnapshot(page)).runtime?.historyPastCount).toBe(
      historyBefore,
    );
    expect((await getSnapshot(page)).runtime?.dirty).toBe(false);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("edits actor/world settings and controls through undoable form inspector", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-actors-fixture.html");
    await page.getByTestId("kveria-canvas-node-node-actor").click();
    await expect(
      page.getByTestId("kveria-canvas-actor-inspector"),
    ).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-actor-enabled")).toBeChecked();

    // Invalid initial state JSON keeps previous canonical value.
    const initialBefore = JSON.stringify(
      (await getFixtureDocument(page)).nodes,
    );
    const stateField = page.getByTestId("kveria-canvas-actor-initial-state");
    await stateField.fill("{bad json");
    await stateField.blur();
    await expect(page.getByTestId("kveria-canvas-actor-error")).toBeVisible();
    expect(JSON.stringify((await getFixtureDocument(page)).nodes)).toBe(
      initialBefore,
    );
    await stateField.fill('{"count": 0, "phase": "test"}');
    await stateField.blur();
    await expect
      .poll(async () => {
        const node = (await getFixtureDocument(page)).nodes.find(
          (item) => item.id === "node-actor",
        );
        const actor = node?.extensions?.["kveria.actor"] as
          { readonly state?: Record<string, unknown> } | undefined;
        return actor?.state?.phase;
      })
      .toBe("test");

    // Tags and lifecycle edits.
    const tags = page.getByTestId("kveria-canvas-actor-tags");
    await tags.fill("hero, boss");
    await tags.blur();
    await expect
      .poll(async () => {
        const node = (await getFixtureDocument(page)).nodes.find(
          (item) => item.id === "node-actor",
        );
        const actor = node?.extensions?.["kveria.actor"] as
          { readonly tags?: readonly string[] } | undefined;
        return actor?.tags;
      })
      .toEqual(["hero", "boss"]);
    const spawn = page.getByTestId("kveria-canvas-actor-spawn-at");
    await spawn.fill("0");
    await spawn.blur();
    const despawn = page.getByTestId("kveria-canvas-actor-despawn-at");
    await despawn.fill("800");
    await despawn.blur();
    await expect
      .poll(async () => {
        const node = (await getFixtureDocument(page)).nodes.find(
          (item) => item.id === "node-actor",
        );
        const actor = node?.extensions?.["kveria.actor"] as
          | {
              readonly lifecycle?: {
                readonly spawnAtMs?: number;
                readonly despawnAtMs?: number;
              };
            }
          | undefined;
        return actor?.lifecycle;
      })
      .toEqual({ spawnAtMs: 0, despawnAtMs: 800 });

    // Behavior program edit validates parse errors and commits valid code.
    const program = page.getByTestId("kveria-canvas-actor-behavior-program");
    await program.fill("let broken = ;");
    await program.blur();
    await expect(
      page.getByTestId("kveria-canvas-actor-behavior-diagnostics"),
    ).toBeVisible();
    await program.fill(
      'state.count = state.count + 1; emit.action({ type: "world.set", name: "custom", value: 7 });',
    );
    await program.blur();
    await expect
      .poll(
        async () =>
          (await page.getByTestId("kveria-canvas-actor-state").textContent()) ??
          "",
      )
      .toContain('"custom": 7');

    // Undo/redo restores behavior edit.
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(
        async () =>
          (await page.getByTestId("kveria-canvas-actor-state").textContent()) ??
          "",
      )
      .not.toContain('"custom": 7');
    await page.getByTestId("kveria-canvas-undo").click();
    await page.getByTestId("kveria-canvas-undo").click();
    await page.getByTestId("kveria-canvas-undo").click();
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(async () => {
        const node = (await getFixtureDocument(page)).nodes.find(
          (item) => item.id === "node-actor",
        );
        const actor = node?.extensions?.["kveria.actor"] as
          { readonly tags?: readonly string[] } | undefined;
        return actor?.tags;
      })
      .toEqual(["hero"]);

    // Select control node and form-edit a control action.
    await page
      .getByTestId("kveria-canvas-node-node-control")
      .click({ position: { x: 24, y: 12 } });
    await expect(
      page.getByTestId("kveria-canvas-actor-controls"),
    ).toBeVisible();
    const controlRow = page.getByTestId("kveria-canvas-actor-control-2");
    await expect(controlRow).toBeVisible();
    await controlRow
      .getByTestId("kveria-canvas-actor-control-2-action-type")
      .selectOption("world.set");
    await controlRow
      .getByTestId("kveria-canvas-actor-control-2-action-name")
      .fill("editedWorld");
    await controlRow
      .getByTestId("kveria-canvas-actor-control-2-action-value")
      .fill("42");
    await controlRow.getByTestId("kveria-canvas-actor-control-2-apply").click();
    await expect
      .poll(async () => {
        const node = (await getFixtureDocument(page)).nodes.find(
          (item) => item.id === "node-control",
        );
        const actor = node?.extensions?.["kveria.actor"] as
          | {
              readonly controls?: readonly {
                readonly id: string;
                readonly action: {
                  readonly type: string;
                  readonly name?: string;
                  readonly value?: unknown;
                };
              }[];
            }
          | undefined;
        const control = actor?.controls?.[2];
        return `${control?.action.type}:${control?.action.name}:${String(control?.action.value)}`;
      })
      .toBe("world.set:editedWorld:42");
    await page.getByTestId("kveria-canvas-actor-control-add").click();
    await expect
      .poll(async () => {
        const node = (await getFixtureDocument(page)).nodes.find(
          (item) => item.id === "node-control",
        );
        const actor = node?.extensions?.["kveria.actor"] as
          { readonly controls?: readonly unknown[] } | undefined;
        return actor?.controls?.length ?? 0;
      })
      .toBe(12);

    // World settings validation and commit.
    const tickRate = page.getByTestId("kveria-canvas-actor-tick-rate");
    await tickRate.fill("99");
    await tickRate.blur();
    await expect(
      page.getByTestId("kveria-canvas-actor-world-error"),
    ).toBeVisible();
    expect(
      (
        (await getFixtureDocument(page)) as unknown as {
          readonly extensions?: Record<string, unknown>;
        }
      ).extensions?.["kveria.actorWorld"],
    ).toMatchObject({ tickRate: 10 });
    await tickRate.fill("20");
    await tickRate.blur();
    await expect
      .poll(async () => {
        const doc = (await getFixtureDocument(page)) as unknown as {
          readonly extensions?: Record<string, { readonly tickRate?: number }>;
        };
        return doc.extensions?.["kveria.actorWorld"]?.tickRate;
      })
      .toBe(20);
    const vars = page.getByTestId("kveria-canvas-actor-world-variables");
    await vars.fill('{"light": false, "score": 0, "custom": "yes"}');
    await vars.blur();
    await expect
      .poll(async () => {
        const doc = (await getFixtureDocument(page)) as unknown as {
          readonly extensions?: Record<
            string,
            { readonly variables?: Record<string, unknown> }
          >;
        };
        return doc.extensions?.["kveria.actorWorld"]?.variables?.custom;
      })
      .toBe("yes");

    // Add control node toolbar creates undoable default actor control node.
    await page.getByTestId("kveria-canvas-add-control").click();
    await expect
      .poll(
        async () =>
          (await getFixtureDocument(page)).nodes.filter(
            (node) => node.type === "control",
          ).length,
      )
      .toBe(2);
    const newControl = (await getFixtureDocument(page)).nodes.find(
      (node) => node.type === "control" && node.id !== "node-control",
    );
    expect(newControl?.id).toBeDefined();
    const newActor = newControl?.extensions?.["kveria.actor"] as
      | {
          readonly controls?: readonly {
            readonly kind?: string;
            readonly action?: { readonly type?: string };
          }[];
        }
      | undefined;
    expect(newActor?.controls).toHaveLength(1);
    expect(newActor?.controls?.[0]?.action?.type).toBe("event.emit");
    await expect(
      page.getByTestId(`kveria-canvas-node-control-${newControl!.id}-emit`),
    ).toBeVisible();

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("resolves plugin behavior/generator nodes asynchronously and fails closed on denial", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-actors-fixture.html");
    // Plugin generator output appears in derived document.
    await expect
      .poll(async () =>
        (await getSnapshot(page)).runtime?.renderableDocument.nodes.some(
          (node) => node.id.startsWith("gen-live:p"),
        ),
      )
      .toBe(true);
    // Plugin behavior state/action applied after async fetch + replay.
    await expect
      .poll(async () => {
        const stateText =
          (await page.getByTestId("kveria-canvas-actor-state").textContent()) ??
          "";
        return stateText;
      })
      .toContain('"count": 1');
    await expect
      .poll(async () => {
        const target = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.nodes.find(
          (node) => node.id === "plugin-target",
        );
        return target?.style?.opacity;
      })
      .toBeCloseTo(0.25, 2);

    // Generator rerun effect invalidates plugin generator cache and invokes again.
    const before = await page.evaluate(() =>
      (
        window as unknown as { __kveriaCanvasActorsFixture?: ActorsFixtureApi }
      ).__kveriaCanvasActorsFixture!.getPluginStats(),
    );
    await page
      .getByTestId("kveria-canvas-node-control-node-control-rerun-generator")
      .click();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __kveriaCanvasActorsFixture?: ActorsFixtureApi;
              }
            ).__kveriaCanvasActorsFixture!.getPluginStats().generatorCalls,
        ),
      )
      .toBeGreaterThan(before.generatorCalls);

    // Denied plugin calls fail closed with diagnostics and no generated nodes.
    await page.evaluate(() => {
      (
        window as unknown as { __kveriaCanvasActorsFixture?: ActorsFixtureApi }
      ).__kveriaCanvasActorsFixture!.setMotionHostMode("deny");
    });
    await expect
      .poll(
        async () =>
          (await page
            .getByTestId("kveria-canvas-actor-diagnostics")
            .textContent()) ?? "",
      )
      .toContain("Plugin behavior invocation failed");
    await expect
      .poll(async () =>
        (await getSnapshot(page)).runtime?.renderableDocument.nodes.some(
          (node) => node.id.startsWith("gen-live:p"),
        ),
      )
      .toBe(false);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("exports static and animated SVG using deterministic actor simulation", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.goto("/canvas-actors-fixture.html");
    await expect
      .poll(async () => {
        const actor = (
          await getSnapshot(page)
        ).runtime?.renderableDocument.nodes.find(
          (node) => node.id === "node-actor",
        );
        return actor?.position.x;
      })
      .toBe(90);

    // Static SVG at 0ms and 500ms differ because actor simulation advances.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(page.getByTestId("kveria-canvas-export-dialog")).toBeVisible();
    await page.getByTestId("kveria-canvas-export-format").selectOption("svg");
    await page.getByTestId("kveria-canvas-export-file-name").fill("actors-0");
    const timeInput = page.getByTestId("kveria-canvas-export-time");
    await timeInput.fill("0");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(
      page.getByTestId("kveria-canvas-export-dialog"),
    ).not.toBeVisible();

    await page.getByTestId("kveria-canvas-export").click();
    await page.getByTestId("kveria-canvas-export-format").selectOption("svg");
    await page.getByTestId("kveria-canvas-export-file-name").fill("actors-500");
    await page.getByTestId("kveria-canvas-export-time").fill("0.5");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(
      page.getByTestId("kveria-canvas-export-dialog"),
    ).not.toBeVisible();

    const exported = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaCanvasActorsExports");
      return raw === null
        ? null
        : (JSON.parse(raw) as Record<string, { readonly content: string }>);
    });
    expect(exported?.["actors-0.svg"]).toBeDefined();
    expect(exported?.["actors-500.svg"]).toBeDefined();
    const svg0 = exported?.["actors-0.svg"]?.content ?? "";
    const svg500 = exported?.["actors-500.svg"]?.content ?? "";
    expect(svg0).not.toBe(svg500);
    // At 500ms tick 5 hides node-target; the static frame omits it.
    expect(svg0).toContain("Target node");
    expect(svg500).not.toContain("Target node");
    // Actor body runtime opacity reflects event branch only after external event,
    // so exported frames stay deterministic from tick 0 with no external actions.

    // Animated SVG samples actor simulation monotonically from 0.
    await page.getByTestId("kveria-canvas-export").click();
    await page
      .getByTestId("kveria-canvas-export-format")
      .selectOption("animated-svg");
    await expect(
      page.getByTestId("kveria-canvas-export-frame-rate"),
    ).toHaveValue("10");
    await page
      .getByTestId("kveria-canvas-export-file-name")
      .fill("actors-anim");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(
      page.getByTestId("kveria-canvas-export-dialog"),
    ).not.toBeVisible();
    const animated = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaCanvasActorsExports");
      return raw === null
        ? null
        : (JSON.parse(raw) as Record<string, { readonly content: string }>);
    });
    const svg = animated?.["actors-anim.svg"]?.content ?? "";
    expect(svg).toContain('data-export-animated="true"');
    expect(svg).toContain('data-export-frames="10"');
    expect(svg).toContain('data-frame-index="0"');
    expect(svg).toContain('data-frame-index="9"');
    expect((svg.match(/data-node-id="node-target"/g) ?? []).length).toBe(4);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
