import { expect, test, type Page } from "@playwright/test";

interface FixtureNode {
  readonly id: string;
  readonly type: string;
  readonly typeVersion: number;
  readonly position: { readonly x: number; readonly y: number };
  readonly data: Record<string, unknown>;
}

interface FixtureDocument {
  readonly nodes: readonly FixtureNode[];
}

async function getFixtureDocument(page: Page): Promise<FixtureDocument> {
  return page.evaluate(() => {
    const fixture = (
      window as unknown as {
        __kveriaCanvasSdkFixture?: {
          getDocument?: () => FixtureDocument;
        };
      }
    ).__kveriaCanvasSdkFixture;
    if (fixture?.getDocument === undefined) {
      throw new Error("Fixture document bridge missing");
    }
    return fixture.getDocument();
  });
}

async function dragFromTo(
  page: Page,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(25);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.waitForTimeout(25);
  await page.mouse.up();
  await page.waitForTimeout(50);
}

test.describe("Canvas Node Extension SDK E2E", () => {
  test("isolates trusted/declarative DOM controls and runs sandboxed RPC allow/deny/timeout under CSP", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/canvas-sdk-fixture.html");
    await expect(page.getByTestId("fixture-title")).toHaveText(
      "Canvas SDK Fixture",
    );
    await expect(
      page.getByTestId("kveria-canvas-node-trusted-note-1"),
    ).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-node-decl-1")).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-node-unknown-1"),
    ).toBeVisible();

    // Unknown node fallback preserves type/fields and reports export warning.
    const unknownCard = page.getByTestId("kveria-canvas-node-unknown-1");
    await expect(unknownCard).toContainText("future.widget");
    await expect(unknownCard).toContainText("Preserved unknown node type");
    await expect(page.getByTestId("fixture-export-warnings")).toContainText(
      "future.widget",
    );

    // Trusted DOM note: editing works, wheel/drag do not pan/zoom/move canvas.
    const noteText = page.getByTestId("kveria-canvas-node-text-trusted-note-1");
    await expect(noteText).toHaveClass(/nodrag/);
    await expect(noteText).toHaveClass(/nowheel/);
    await expect(noteText).toHaveClass(/nopan/);
    await noteText.fill("Edited trusted note");
    await noteText.blur();
    await expect
      .poll(async () => {
        const doc = await getFixtureDocument(page);
        return doc.nodes.find((node) => node.id === "trusted-note-1")?.data
          .text;
      })
      .toBe("Edited trusted note");

    const noteBox = await page
      .getByTestId("kveria-canvas-node-trusted-note-1")
      .boundingBox();
    const textBox = await noteText.boundingBox();
    if (noteBox === null || textBox === null) {
      throw new Error("Expected trusted note boxes");
    }
    const zoomBefore = await page
      .getByTestId("kveria-canvas-zoom-indicator")
      .textContent();
    await page.mouse.move(
      textBox.x + textBox.width / 2,
      textBox.y + textBox.height / 2,
    );
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(100);
    expect(
      await page.getByTestId("kveria-canvas-zoom-indicator").textContent(),
    ).toBe(zoomBefore);
    await dragFromTo(
      page,
      {
        x: textBox.x + textBox.width / 2,
        y: textBox.y + textBox.height / 2,
      },
      {
        x: textBox.x + textBox.width / 2 + 70,
        y: textBox.y + textBox.height / 2 + 40,
      },
    );
    const noteBoxAfter = await page
      .getByTestId("kveria-canvas-node-trusted-note-1")
      .boundingBox();
    expect(Math.abs((noteBoxAfter?.x ?? 0) - noteBox.x)).toBeLessThan(2);
    expect(Math.abs((noteBoxAfter?.y ?? 0) - noteBox.y)).toBeLessThan(2);

    // Trusted drag grip still moves the node.
    const grip = page.getByTestId("kveria-canvas-node-drag-trusted-note-1");
    const readTrustedX = async (): Promise<number> => {
      const doc = await getFixtureDocument(page);
      return (
        doc.nodes.find((node) => node.id === "trusted-note-1")?.position.x ?? 0
      );
    };
    const dragTrustedGrip = async (): Promise<void> => {
      const gripBox = await grip.boundingBox();
      if (gripBox === null) {
        throw new Error("Expected trusted drag grip");
      }
      await dragFromTo(
        page,
        {
          x: gripBox.x + gripBox.width / 2,
          y: gripBox.y + gripBox.height / 2,
        },
        {
          x: gripBox.x + gripBox.width / 2 + 80,
          y: gripBox.y + gripBox.height / 2 + 50,
        },
      );
    };
    await dragTrustedGrip();
    if ((await readTrustedX()) <= 40) {
      // React Flow can drop a synthetic drag if the previous controlled edit
      // re-renders the node between pointerdown and pointermove under CI load.
      await dragTrustedGrip();
    }
    await expect.poll(readTrustedX).toBeGreaterThan(60);

    // Declarative node form controls update through host commands only.
    const titleField = page.getByTestId(
      "kveria-canvas-node-field-decl-1-title",
    );
    await expect(titleField).toHaveClass(/nodrag/);
    await expect(titleField).toHaveClass(/nowheel/);
    await expect(titleField).toHaveClass(/nopan/);
    await titleField.fill("Updated Form");
    await titleField.blur();
    await expect
      .poll(async () => {
        const doc = await getFixtureDocument(page);
        return doc.nodes.find((node) => node.id === "decl-1")?.data.title;
      })
      .toBe("Updated Form");
    await expect(titleField).toHaveValue("Updated Form");
    await page.waitForTimeout(100);
    const declBefore = await getFixtureDocument(page);
    const declPositionBefore = declBefore.nodes.find(
      (node) => node.id === "decl-1",
    )?.position;
    const viewportTransformBefore = await page
      .locator(".react-flow__viewport")
      .getAttribute("style");
    const declFieldBox = await titleField.boundingBox();
    if (declFieldBox === null) {
      throw new Error("Expected declarative field box");
    }
    await page.mouse.move(
      declFieldBox.x + declFieldBox.width / 2,
      declFieldBox.y + declFieldBox.height / 2,
    );
    await page.mouse.wheel(0, 240);
    await dragFromTo(
      page,
      {
        x: declFieldBox.x + declFieldBox.width / 2,
        y: declFieldBox.y + declFieldBox.height / 2,
      },
      {
        x: declFieldBox.x + declFieldBox.width / 2 + 60,
        y: declFieldBox.y + declFieldBox.height / 2 + 30,
      },
    );
    const declAfter = await getFixtureDocument(page);
    expect(
      declAfter.nodes.find((node) => node.id === "decl-1")?.position,
    ).toEqual(declPositionBefore);
    expect(
      await page.locator(".react-flow__viewport").getAttribute("style"),
    ).toBe(viewportTransformBefore);
    await expect(page.getByTestId("kveria-canvas-zoom-indicator")).toHaveText(
      zoomBefore ?? "100%",
    );

    // Sandboxed iframe strict sandbox attributes + CSP isolation.
    const sandboxIframe = page.getByTestId(
      "kveria-canvas-sandbox-iframe-sandbox-1",
    );
    await expect(sandboxIframe).toBeVisible();
    expect(await sandboxIframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(await sandboxIframe.getAttribute("referrerpolicy")).toBe(
      "no-referrer",
    );

    await expect
      .poll(
        async () => {
          const doc = await getFixtureDocument(page);
          return doc.nodes.find((node) => node.id === "sandbox-1")?.data
            .telemetry;
        },
        { timeout: 15_000 },
      )
      .toBeDefined();

    await expect
      .poll(async () => {
        const doc = await getFixtureDocument(page);
        return doc.nodes.find((node) => node.id === "sandbox-1")?.data
          .lastUpdate;
      })
      .toEqual({ done: true });

    const doc = await getFixtureDocument(page);
    const sandboxNode = doc.nodes.find((node) => node.id === "sandbox-1");
    const telemetry = sandboxNode?.data.telemetry as
      Record<string, unknown> | undefined;
    expect(telemetry).toBeDefined();
    expect(telemetry?.nodeGet).toMatchObject({
      nodeId: "sandbox-1",
      type: "demo.sandbox",
      readOnly: false,
      hasData: true,
    });
    expect(telemetry?.update).toBe("ok");
    expect(telemetry?.vaultRead).toBe("CAPABILITY_DENIED");
    expect(telemetry?.mediaResolve).toBe("CAPABILITY_DENIED");
    expect(telemetry?.approval).toBe("TIMEOUT");
    expect(telemetry?.export).toMatchObject({
      nodeId: "sandbox-1",
      format: "html",
      formats: ["html"],
    });
    expect(telemetry?.payload).toBe("PAYLOAD_TOO_LARGE");
    expect(telemetry?.unknownMethod).toBe("UNKNOWN_METHOD");
    expect(telemetry?.actionDispatch).toMatchObject({
      ok: true,
      applied: true,
      appliedCount: 1,
    });
    await expect
      .poll(async () => {
        const state = await page
          .getByTestId("kveria-canvas-actor-state")
          .textContent();
        return state ?? "";
      })
      .toContain('"light": true');
    await expect(
      page.getByTestId("kveria-canvas-sandbox-iframe-sandbox-restricted-1"),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const doc = await getFixtureDocument(page);
        return (
          doc.nodes.find((node) => node.id === "sandbox-restricted-1")?.data
            .telemetry as Record<string, unknown> | undefined
        )?.actionDispatch;
      })
      .toBe("CAPABILITY_DENIED");
    expect(telemetry?.probes).toEqual({
      parentDocument: false,
      topLocation: false,
      kveria: "undefined",
      ipcRenderer: "undefined",
      require: "undefined",
      process: "undefined",
      electron: "undefined",
      localStorage: "blocked",
    });

    // Renderer output is isolated from parent document; parent DOM has no injected HTML.
    const html = await page.content();
    expect(html).not.toContain("should-not-be-reachable");
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
