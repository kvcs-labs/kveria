import { expect, test, type Locator, type Page } from "@playwright/test";
import { EXAMPLE_THEME_CONTRIBUTION } from "../fixtures/plugin-theme-example.ts";

interface RecordedBridgeState {
  readonly relocations: Array<{
    readonly vaultIdOrPath: string;
    readonly sourceRefId: string;
    readonly nextRootUri: string;
  }>;
  readonly doctorRuns: Array<{
    readonly vaultId: string;
    readonly checkHorizons?: boolean;
    readonly checkCharCutoffs?: boolean;
  }>;
  readonly pluginInstalls: Array<{
    readonly bundlePath: string;
    readonly expectedBundleSha256?: string;
    readonly overwrite?: boolean;
  }>;
  readonly ptyOpens: Array<{
    readonly command: string;
    readonly cols?: number;
    readonly rows?: number;
  }>;
  readonly ptyWrites: Array<{
    readonly sessionId: string;
    readonly data: string;
  }>;
  readonly ptyCloses: Array<{ readonly sessionId: string }>;
  readonly ptyApprovals: Array<{ readonly approved: boolean }>;
  readonly profileUpdates: Array<Record<string, unknown>>;
  readonly credentialRequests: Array<{
    readonly keyRef: string;
    readonly secretLength: number;
    readonly providerId?: string;
    readonly label?: string;
  }>;
  readonly credentialDeletes: Array<string>;
  readonly popouts: Array<{
    readonly panel: string;
    readonly title: string;
    readonly notePath?: string;
  }>;
  readonly windowActions: string[];
  readonly externalUrls: string[];
}

interface AttachedErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
}

interface RecordedProviderRunRequest {
  readonly providerId?: string;
  readonly model?: string;
  readonly kind?: string;
  readonly baseUrl?: string;
  readonly sessionId?: string;
}

interface RecordedDropImportRequest {
  readonly vaultId?: string;
  readonly items: readonly {
    readonly path: string;
    readonly name?: string;
  }[];
  readonly folderAccess?: string;
}

function attachErrorTracker(page: Page): AttachedErrorTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  return { consoleErrors, pageErrors };
}

async function installDeterministicKveriaBridge(
  page: Page,
  options: {
    readonly pdfDocumentUrl?: string;
    readonly persistProfile?: boolean;
    readonly ebookDocument?: Record<string, unknown>;
    readonly ebookErrorCode?: string;
    readonly ebookErrorMessage?: string;
    readonly initialNativeFullscreen?: boolean;
  } = {},
): Promise<void> {
  await page.addInitScript((initOptions) => {
    try {
      if (window.top !== window) {
        return;
      }
    } catch {
      return;
    }
    const dataListeners = new Set<
      (event: { readonly sessionId: string; readonly data: string }) => void
    >();
    const exitListeners = new Set<
      (event: {
        readonly sessionId: string;
        readonly exitCode: number;
        readonly signal?: number;
      }) => void
    >();

    let nextSessionSeq = 0;

    const mockLog: RecordedBridgeState = {
      relocations: [],
      doctorRuns: [],
      pluginInstalls: [],
      ptyOpens: [],
      ptyWrites: [],
      ptyCloses: [],
      ptyApprovals: [],
      profileUpdates: [],
      credentialRequests: [],
      credentialDeletes: [],
      popouts: [],
      windowActions: [],
      externalUrls: [],
    };

    let nativeFullscreenState = initOptions.initialNativeFullscreen === true;

    const storedCredentials = new Map<
      string,
      {
        readonly keyRef: string;
        readonly profileId: string;
        readonly providerId?: string;
        readonly headerName: string;
        readonly scheme: "Bearer" | "Raw";
        readonly label?: string;
        readonly createdAt: string;
        readonly updatedAt: string;
      }
    >();

    const bridge = {
      openExternalUrl(request: { readonly url: string }) {
        mockLog.externalUrls.push(request.url);
        return Promise.resolve({ opened: true });
      },
      relocateVaultSource(request: {
        readonly vaultIdOrPath: string;
        readonly sourceRefId: string;
        readonly nextRootUri: string;
      }) {
        mockLog.relocations.push(request);
        return Promise.resolve({ ok: true, ...request });
      },
      runDoctor(request: {
        readonly vaultId: string;
        readonly checkHorizons?: boolean;
        readonly checkCharCutoffs?: boolean;
      }) {
        mockLog.doctorRuns.push(request);
        return Promise.resolve({ ok: true, ...request });
      },
      installLocalPlugin(request: {
        readonly bundlePath: string;
        readonly expectedBundleSha256?: string;
        readonly overwrite?: boolean;
      }) {
        mockLog.pluginInstalls.push(request);
        return Promise.resolve({ ok: true, ...request });
      },
      openPty(request: {
        readonly command: string;
        readonly args?: readonly string[];
        readonly cwd?: string;
        readonly cols?: number;
        readonly rows?: number;
        readonly title?: string;
      }) {
        nextSessionSeq += 1;
        const sessionId = `pty-e2e-${nextSessionSeq}`;
        mockLog.ptyOpens.push({
          command: request.command,
          ...(request.cols !== undefined ? { cols: request.cols } : {}),
          ...(request.rows !== undefined ? { rows: request.rows } : {}),
        });
        const record = {
          sessionId,
          pid: 42000 + nextSessionSeq,
          command: request.command,
          cwd: request.cwd ?? "/workspace/kveria",
          cols: request.cols ?? 80,
          rows: request.rows ?? 24,
          createdAt: "2026-12-09T18:00:00.000Z",
        };
        queueMicrotask(() => {
          for (const listener of dataListeners) {
            listener({
              sessionId,
              data: "\x1b[32mkveria-pty$\x1b[0m ready\r\n",
            });
          }
        });
        return Promise.resolve(record);
      },
      writePty(request: { readonly sessionId: string; readonly data: string }) {
        mockLog.ptyWrites.push(request);
        queueMicrotask(() => {
          for (const listener of dataListeners) {
            listener({ sessionId: request.sessionId, data: request.data });
          }
        });
        return Promise.resolve();
      },
      resizePty() {
        return Promise.resolve();
      },
      closePty(request: { readonly sessionId: string }) {
        mockLog.ptyCloses.push(request);
        queueMicrotask(() => {
          for (const listener of exitListeners) {
            listener({ sessionId: request.sessionId, exitCode: 0 });
          }
        });
        return Promise.resolve({ sessionId: request.sessionId, closed: true });
      },
      setPtyApproval(request: { readonly approved: boolean }) {
        mockLog.ptyApprovals.push(request);
        return Promise.resolve({ approved: request.approved });
      },
      updateProfile(request: Record<string, unknown>) {
        mockLog.profileUpdates.push(request);
        if (initOptions.persistProfile === true) {
          const storedRaw = localStorage.getItem("__kveriaE2eProfile");
          const stored =
            storedRaw !== null
              ? (JSON.parse(storedRaw) as Record<string, unknown>)
              : {
                  schemaVersion: 1,
                  id: "default",
                  locale: "en",
                  theme: "system",
                  vimPreviewEnabled: false,
                  recentVaultIds: [],
                  providers: [],
                  keymapOverrides: {},
                };
          const previousAppearance =
            typeof stored.appearance === "object" && stored.appearance !== null
              ? (stored.appearance as Record<string, unknown>)
              : {};
          const requestAppearance =
            typeof request.appearance === "object" &&
            request.appearance !== null
              ? (request.appearance as Record<string, unknown>)
              : null;
          const nextProfile = {
            ...stored,
            ...request,
            ...(requestAppearance !== null
              ? { appearance: { ...previousAppearance, ...requestAppearance } }
              : {}),
          };
          localStorage.setItem(
            "__kveriaE2eProfile",
            JSON.stringify(nextProfile),
          );
          return Promise.resolve({ profile: nextProfile });
        }
        return Promise.resolve({ profile: request });
      },
      storeCredential(request: {
        readonly keyRef: string;
        readonly secret: string;
        readonly providerId?: string;
        readonly label?: string;
        readonly headerName?: string;
        readonly scheme?: "Bearer" | "Raw";
      }) {
        mockLog.credentialRequests.push({
          keyRef: request.keyRef,
          secretLength: request.secret.length,
          ...(request.providerId !== undefined
            ? { providerId: request.providerId }
            : {}),
          ...(request.label !== undefined ? { label: request.label } : {}),
        });
        const entry = {
          keyRef: request.keyRef,
          profileId: "default",
          ...(request.providerId !== undefined
            ? { providerId: request.providerId }
            : {}),
          headerName: request.headerName ?? "Authorization",
          scheme: request.scheme ?? "Bearer",
          ...(request.label !== undefined ? { label: request.label } : {}),
          createdAt: "2026-12-16T00:00:00.000Z",
          updatedAt: "2026-12-16T00:00:00.000Z",
        };
        storedCredentials.set(request.keyRef, entry);
        return Promise.resolve({ entry });
      },
      deleteCredential(request: { readonly keyRef: string }) {
        const deleted = storedCredentials.delete(request.keyRef);
        mockLog.credentialDeletes.push(request.keyRef);
        return Promise.resolve({ keyRef: request.keyRef, deleted });
      },
      listCredentials() {
        return Promise.resolve({ entries: [...storedCredentials.values()] });
      },
      popoutPanel(request: {
        readonly panel: string;
        readonly title: string;
        readonly notePath?: string;
      }) {
        mockLog.popouts.push(request);
        return Promise.resolve({
          windowId: `e2e-float-${mockLog.popouts.length}`,
          nativeWindowed: false,
        });
      },
      minimizeWindow() {
        mockLog.windowActions.push("minimize");
        return Promise.resolve({
          ok: true,
          maximized: false,
          minimized: true,
        });
      },
      toggleMaximizeWindow() {
        mockLog.windowActions.push("toggleMaximize");
        const nextMaximized =
          mockLog.windowActions.filter((a) => a === "toggleMaximize").length %
            2 ===
          1;
        return Promise.resolve({
          ok: true,
          maximized: nextMaximized,
          minimized: false,
        });
      },
      closeWindow() {
        mockLog.windowActions.push("close");
        return Promise.resolve({
          ok: true,
          maximized: false,
          minimized: false,
        });
      },
      getWindowState() {
        return Promise.resolve({
          maximized: false,
          minimized: false,
          frameless: true,
          fullscreen: nativeFullscreenState,
          fullScreen: nativeFullscreenState,
        });
      },
      setWindowFullscreen(fullscreen: boolean) {
        nativeFullscreenState = fullscreen === true;
        mockLog.windowActions.push(`fullscreen:${nativeFullscreenState}`);
        return Promise.resolve({
          ok: true,
          fullscreen: nativeFullscreenState,
        });
      },
      toggleWindowFullscreen() {
        nativeFullscreenState = !nativeFullscreenState;
        mockLog.windowActions.push(`fullscreen:${nativeFullscreenState}`);
        return Promise.resolve({
          ok: true,
          fullscreen: nativeFullscreenState,
        });
      },
      ...(initOptions.persistProfile === true
        ? {
            getProfile() {
              const storedRaw = localStorage.getItem("__kveriaE2eProfile");
              const profile =
                storedRaw !== null
                  ? (JSON.parse(storedRaw) as Record<string, unknown>)
                  : null;
              return Promise.resolve({
                profile,
                activeVault: null,
                paths: { profilesDir: "/mock-config/profiles" },
                isFirstLaunch: profile === null,
              });
            },
            completeOnboarding(input: {
              readonly locale: "en" | "zh-CN";
              readonly theme: string;
              readonly createQuickstart: boolean;
            }) {
              const profile = {
                schemaVersion: 1,
                id: "default",
                locale: input.locale,
                theme: input.theme,
                vimPreviewEnabled: false,
                recentVaultIds: input.createQuickstart ? ["quickstart"] : [],
                providers: [],
                keymapOverrides: {},
              };
              localStorage.setItem(
                "__kveriaE2eProfile",
                JSON.stringify(profile),
              );
              return Promise.resolve({
                paths: { profilesDir: "/mock-config/profiles" },
                profile,
                quickstartVault: null,
              });
            },
          }
        : {}),
      ...(initOptions.pdfDocumentUrl !== undefined ||
      initOptions.ebookDocument !== undefined ||
      initOptions.ebookErrorCode !== undefined
        ? {
            readVisualDocument(request: {
              readonly docId?: string;
              readonly filePath?: string;
            }) {
              const docId = request.docId ?? "doc:demo:ebook";
              if (initOptions.ebookErrorCode !== undefined) {
                return Promise.resolve({
                  vaultId: "quickstart-vault",
                  docId,
                  sourceRefId: "visual-media",
                  relativePath: "media/demo-novel.epub",
                  filePath: "/workspace/kveria/media/demo-novel.epub",
                  title: "demo-novel",
                  mediaKind: "other",
                  annotations: [],
                  sidecar: {
                    schemaVersion: 1,
                    docId,
                    annotations: [],
                  },
                  pages: [],
                  errorMessage:
                    initOptions.ebookErrorMessage ??
                    "Ebook parse failed for test.",
                  ebookErrorCode: initOptions.ebookErrorCode,
                });
              }
              if (initOptions.ebookDocument !== undefined) {
                return Promise.resolve({
                  vaultId: "quickstart-vault",
                  docId,
                  sourceRefId: "visual-media",
                  relativePath: "media/demo-novel.epub",
                  filePath: "/workspace/kveria/media/demo-novel.epub",
                  title: "demo-novel",
                  mediaKind: "other",
                  annotations: [],
                  sidecar: {
                    schemaVersion: 1,
                    docId,
                    annotations: [],
                  },
                  pages: [],
                  book: initOptions.ebookDocument,
                });
              }
              return Promise.resolve({
                vaultId: "quickstart-vault",
                docId,
                sourceRefId: "visual-media",
                relativePath: "media/sample.pdf",
                filePath: "/workspace/kveria/media/sample.pdf",
                title: "sample",
                mediaKind: "pdf",
                annotations: [],
                sidecar: {
                  schemaVersion: 1,
                  docId,
                  annotations: [],
                },
                pages: [0, 1, 2].map((pageIndex) => ({
                  pageIndex,
                  label: `sample.pdf #${pageIndex + 1}`,
                  mimeType: "application/pdf",
                  src: initOptions.pdfDocumentUrl,
                })),
              });
            },
          }
        : {}),
      onPtyData(
        listener: (event: {
          readonly sessionId: string;
          readonly data: string;
        }) => void,
      ) {
        dataListeners.add(listener);
        return () => {
          dataListeners.delete(listener);
        };
      },
      onPtyExit(
        listener: (event: {
          readonly sessionId: string;
          readonly exitCode: number;
          readonly signal?: number;
        }) => void,
      ) {
        exitListeners.add(listener);
        return () => {
          exitListeners.delete(listener);
        };
      },
    };

    const host = window as unknown as {
      kveria?: typeof bridge;
      __kveriaMockLog?: RecordedBridgeState;
    };
    host.kveria = bridge;
    host.__kveriaMockLog = mockLog;
  }, options);
}

async function readMockLog(page: Page): Promise<RecordedBridgeState> {
  return page.evaluate(() => {
    const host = window as unknown as {
      readonly __kveriaMockLog?: RecordedBridgeState;
    };
    if (host.__kveriaMockLog === undefined) {
      throw new Error("Expected window.__kveriaMockLog to be installed.");
    }
    return host.__kveriaMockLog;
  });
}

async function getGraphSurfaceId(graphPanel: Locator): Promise<string> {
  const surfaceId = await graphPanel
    .getByTestId("kveria-vault-graph-canvas")
    .getAttribute("data-kveria-graph-surface-id");
  if (surfaceId === null || surfaceId.length === 0) {
    throw new Error("Expected vault graph canvas surface id.");
  }
  return surfaceId;
}

async function waitForGraphSettled(
  page: Page,
  surfaceId: string,
): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const registry = (
        window as unknown as {
          readonly __kveriaVaultGraphTestRegistry?: {
            readonly get?: (key: string) =>
              | {
                  readonly getSnapshot?: () => {
                    readonly runtime?: {
                      readonly layoutActive?: boolean;
                    };
                  };
                }
              | undefined;
          };
        }
      ).__kveriaVaultGraphTestRegistry;
      const snapshot = registry?.get?.(id)?.getSnapshot?.();
      return snapshot !== undefined && snapshot.runtime?.layoutActive === false;
    },
    surfaceId,
    { timeout: 10_000 },
  );
}

async function getGraphNodeClientPoint(
  page: Page,
  graphPanel: Locator,
  entityId: string,
): Promise<{ readonly x: number; readonly y: number }> {
  const canvas = graphPanel.getByTestId("kveria-vault-graph-canvas");
  const box = await canvas.boundingBox();
  if (box === null) {
    throw new Error("Expected vault graph canvas bounding box.");
  }
  const surfaceId = await getGraphSurfaceId(graphPanel);
  const point = await page.evaluate(
    ({ id, entityId: targetId }) => {
      const registry = (
        window as unknown as {
          readonly __kveriaVaultGraphTestRegistry?: {
            readonly get?: (key: string) =>
              | {
                  readonly getNodeScreenPoint?: (nodeId: string) => {
                    readonly x: number;
                    readonly y: number;
                    readonly radius: number;
                  } | null;
                }
              | undefined;
          };
        }
      ).__kveriaVaultGraphTestRegistry;
      return registry?.get?.(id)?.getNodeScreenPoint?.(targetId) ?? null;
    },
    { id: surfaceId, entityId },
  );
  if (point === null) {
    throw new Error(
      `Expected visible graph node "${entityId}" in surface "${surfaceId}".`,
    );
  }
  return { x: box.x + point.x, y: box.y + point.y };
}

async function getGraphSnapshot(
  page: Page,
  graphPanel: Locator,
): Promise<{
  readonly runtime: {
    readonly layoutActive: boolean;
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly clusterCount: number;
    readonly nodes: readonly {
      readonly id: string;
      readonly pinned: boolean;
    }[];
    readonly clusters: readonly {
      readonly clusterId: string;
      readonly kind: string;
    }[];
  };
  readonly canvas: {
    readonly layerIds: readonly string[];
    readonly semanticNodes: readonly { readonly id: string }[];
  } | null;
}> {
  const surfaceId = await getGraphSurfaceId(graphPanel);
  return page.evaluate((id) => {
    const registry = (
      window as unknown as {
        readonly __kveriaVaultGraphTestRegistry?: {
          readonly get?: (key: string) =>
            | {
                readonly getSnapshot?: () => {
                  readonly runtime: {
                    readonly layoutActive: boolean;
                    readonly nodeCount: number;
                    readonly edgeCount: number;
                    readonly clusterCount: number;
                    readonly nodes: readonly {
                      readonly id: string;
                      readonly pinned: boolean;
                    }[];
                    readonly clusters: readonly {
                      readonly clusterId: string;
                      readonly kind: string;
                    }[];
                  };
                  readonly canvas: {
                    readonly layerIds: readonly string[];
                    readonly semanticNodes: readonly { readonly id: string }[];
                  } | null;
                };
              }
            | undefined;
        };
      }
    ).__kveriaVaultGraphTestRegistry;
    const snapshot = registry?.get?.(id)?.getSnapshot?.();
    if (snapshot === undefined) {
      throw new Error(`Expected vault graph hooks for surface "${id}".`);
    }
    return { runtime: snapshot.runtime, canvas: snapshot.canvas };
  }, surfaceId);
}

async function completeOnboardingToQuickstart(page: Page): Promise<void> {
  await page.goto("/");
  await expect(
    page.getByRole("dialog", { name: "Kveria First-Launch Setup" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Select your visual theme" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Light Paper" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("heading", {
      name: "How Your Vault Works",
    }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Create Quickstart Vault" }).click();
  await expect(
    page.getByTestId("kveria-explorer-vault-switcher"),
  ).toContainText("Quickstart Vault");
}

test.describe("Kveria Desktop Workbench Release-Gate E2E", () => {
  test("1. enforces strict CSP without unsafe-inline and completes zero-config onboarding with zh-CN switch/back", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);

    const response = await page.goto("/");
    expect(response).not.toBeNull();
    const cspHeader = response?.headers()["content-security-policy"] ?? "";
    expect(cspHeader).not.toContain("'unsafe-inline'");
    expect(cspHeader).toContain("style-src 'self'");
    expect(cspHeader).toContain("script-src 'self'");
    expect(cspHeader).toContain("connect-src 'self' kveria-media:");
    expect(cspHeader).toContain("worker-src 'self'");

    const metaCsp = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content");
    expect(metaCsp).not.toBeNull();
    expect(metaCsp ?? "").not.toContain("'unsafe-inline'");

    const onboardingDialog = page.getByRole("dialog", {
      name: "Kveria First-Launch Setup",
    });
    await expect(onboardingDialog).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Choose your interface language" }),
    ).toBeVisible();

    // Switch to zh-CN during onboarding and verify localized copy, then switch back to en.
    await page
      .getByRole("button", { name: "Simplified Chinese (zh-CN)" })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Kveria 首次启动向导" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "选择界面语言" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "English (en)" }).click();
    await expect(onboardingDialog).toBeVisible();
    await expect(
      page.getByRole("button", { name: "English (en)" }),
    ).toHaveAttribute("aria-pressed", "true");

    // Step 1 -> Step 2 (Theme: Light Paper)
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("heading", { name: "Select your visual theme" }),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-theme-option-tokyo-night"),
    ).toBeVisible();
    const lightBtn = page.getByRole("button", { name: "Light Paper" });
    await lightBtn.click();
    await expect(lightBtn).toHaveAttribute("aria-pressed", "true");

    // Step 2 -> Step 3 (Vault tour)
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("heading", {
        name: "How Your Vault Works",
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        /Keep your existing folders untouched while viewing and organizing/,
      ),
    ).toBeVisible();

    // Step 3 -> Step 4 (Quickstart Vault)
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("heading", { name: "You're Ready to Go" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Create Quickstart Vault" }).click();

    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Quickstart Vault");
    await expect(page.locator('[data-theme="light"]')).toHaveCount(1);
    await expect(page.getByTestId("kveria-header-qcce-badge")).toContainText(
      "2 grounded",
    );

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("2. Vault Explorer toggles/filters sources, jumps to SourceRefs, and runs RecoveryBar actions", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(explorer).toBeVisible();
    await expect(
      explorer.getByRole("button", { name: "quickstart-note.md" }),
    ).toBeVisible();

    // Toggle Notes folder collapse and expand.
    await explorer
      .getByRole("button", { name: "Collapse folder: Notes" })
      .click();
    await expect(
      explorer.getByRole("button", { name: "quickstart-note.md" }),
    ).toHaveCount(0);
    await explorer
      .getByRole("button", { name: "Expand folder: Notes" })
      .click();
    await expect(
      explorer.getByRole("button", { name: "quickstart-note.md" }),
    ).toBeVisible();

    // Filter Vault sources.
    const filterInput = explorer.getByLabel("Filter Vault sources");
    await filterInput.fill("kvcs-chronicles");
    await expect(
      explorer.getByRole("button", { name: "kvcs-chronicles-ch1.cbz" }),
    ).toBeVisible();
    await expect(
      explorer.getByRole("button", { name: "quickstart-note.md" }),
    ).toHaveCount(0);
    await filterInput.fill("");

    // SourceRef jump: media item opens Reader tab; note item returns to Notes tab.
    await explorer
      .getByRole("button", { name: "kvcs-chronicles-ch1.cbz" })
      .click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-reader"),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("kveria-multimodal-reader")).toBeVisible();

    await explorer.getByRole("button", { name: "quickstart-note.md" }).click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-notes"),
    ).toHaveAttribute("aria-selected", "true");

    // Missing folder recovery action inside Vault Explorer + RecoveryBar actions.
    await explorer
      .getByRole("button", {
        name: "Locate Moved Folder: External Research",
      })
      .click();
    await expect(page.getByTestId("kveria-recovery-notice")).toContainText(
      "Moved folders were re-linked and relocated evidence cards are now synced.",
    );

    const recoveryBar = page.getByTestId("kveria-recovery-bar");
    await recoveryBar
      .getByRole("button", { name: "Rebuild Search & Thumbnail Cache" })
      .click();
    await expect(page.getByTestId("kveria-recovery-notice")).toContainText(
      "Search index and visual thumbnail cache were rebuilt locally.",
    );

    await recoveryBar
      .getByRole("button", { name: "Verify Grounded Citations" })
      .click();
    await expect(page.getByTestId("kveria-recovery-notice")).toContainText(
      "Verification finished: one or more citations need review",
    );

    await recoveryBar.getByRole("button", { name: "Dismiss notice" }).click();
    await expect(page.getByTestId("kveria-recovery-notice")).toHaveCount(0);

    const mockLog = await readMockLog(page);
    expect(mockLog.relocations.length).toBeGreaterThanOrEqual(1);
    expect(mockLog.doctorRuns).toHaveLength(1);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("3. CodeMirror 6 Live Preview toolbar edits text, EvidenceCard jumps K-5 span, and :vim on toggles modal mode", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // Verify borderless CodeMirror 6 editor with zero permanent formatting toolbar and `/` slash menu.
    await expect(page.getByTestId("kveria-editor-borderless")).toBeVisible();
    await expect(
      page.getByRole("toolbar", { name: "Markdown formatting toolbar" }),
    ).toHaveCount(0);

    const cmContent = page.locator(
      '.kveria-editor-viewport [aria-label="Kveria Markdown Editor"]',
    );
    await expect(cmContent).toBeVisible();
    await cmContent.click();
    await page.keyboard.type("\n/");
    await expect(page.getByTestId("kveria-editor-slash-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("kveria-editor-slash-menu")).toHaveCount(0);

    await page.keyboard.type("\n/");
    await expect(page.getByTestId("kveria-editor-slash-menu")).toBeVisible();
    await page.getByTestId("kveria-slash-bold").click();
    await expect(cmContent).toContainText("**bold**");

    // Jump to K-5 citation span via status bar QCCE badge -> Evidence Inspector.
    await page.getByTestId("kveria-header-qcce-badge").click();
    const inspector = page.getByTestId("kveria-evidence-inspector");
    await expect(inspector).toBeVisible();

    await inspector
      .getByRole("button", { name: "Jump to Source: K-5 UTF-8 Byte Grounding" })
      .click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-notes"),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("kveria-k5-badge")).toHaveAttribute(
      "data-status",
      "verified",
    );
    await expect(page.getByTestId("kveria-k5-badge")).toHaveText(
      "Verified K-5",
    );
    await expect(
      page.locator(".kveria-editor-viewport .cm-kv-k5-highlight"),
    ).toHaveCount(1);

    // Toggle Vim preview via status bar Vim chip.
    await page.getByTestId("kveria-vim-badge").click();
    await expect(page.getByTestId("kveria-vim-badge")).toHaveText("VIM NORMAL");

    await page.getByTestId("kveria-vim-badge").click();
    await expect(page.getByTestId("kveria-vim-badge")).toHaveText("Standard");

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("4. L0 Multimodal Reader inspects comic/PDF regions, selects VisualRegionAnchor, and persists visual bookmarks", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    await page
      .getByTestId("kveria-vault-explorer")
      .getByRole("button", { name: "kvcs-chronicles-ch1.cbz" })
      .click();
    const reader = page.getByTestId("kveria-multimodal-reader");
    await expect(reader).toBeVisible();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 1 / 2",
    );

    // Initial anchor shows OCR Verbatim epistemic badge.
    await expect(
      page.getByTestId("kveria-reader-epistemic-badge"),
    ).toHaveAttribute("data-epistemic", "ocr-verbatim");
    await expect(page.getByTestId("kveria-reader-epistemic-badge")).toHaveText(
      "OCR Verbatim",
    );

    // Select second VisualRegionAnchor (diagram -> AI Visual Description (Inferred)).
    const vlmOverlay = reader.locator(
      '[data-testid="kveria-visual-anchor-overlay"][data-anchor-id="demo-anchor-vlm-2"]',
    );
    await vlmOverlay.click();
    await expect(vlmOverlay).toHaveAttribute("data-active", "true");
    await expect(
      page.getByTestId("kveria-reader-epistemic-badge"),
    ).toHaveAttribute("data-epistemic", "vlm-caption");
    await expect(
      page.getByTestId("kveria-reader-active-inspector"),
    ).toContainText(
      "Architecture diagram mapping VisualAnchor normalized coordinates to KVCS SourceSpan.",
    );

    // Add visual bookmark on Page 1.
    await reader.getByRole("button", { name: "Add Visual Bookmark" }).click();
    const bookmarksList = page.getByTestId("kveria-reader-bookmarks");
    await expect(bookmarksList).toBeVisible();
    await expect(bookmarksList.locator("li")).toHaveCount(1);

    // Navigate to Page 2, zoom, toggle two-page spread & LTR direction.
    await reader.getByRole("button", { name: "Next Page" }).click();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 2 / 2",
    );
    await reader.getByRole("button", { name: "Zoom In" }).click();
    await expect(page.getByTestId("kveria-reader-zoom-reset")).toHaveText(
      "125%",
    );
    await reader.getByRole("button", { name: "LTR" }).click();
    await expect(reader).toHaveAttribute("data-direction", "ltr");

    const spreadBtn = reader.getByRole("button", {
      name: "Two-Page Spread",
      exact: true,
    });
    await spreadBtn.click();
    await expect(spreadBtn).toHaveAttribute("aria-pressed", "true");
    await spreadBtn.click();
    await expect(spreadBtn).toHaveAttribute("aria-pressed", "false");

    // Verify bookmark persists across tab switches and jumps back to Page 1.
    await page.getByTestId("kveria-topbar-tab-tab-notes").click();
    await page.getByTestId("kveria-topbar-tab-tab-reader").click();
    await expect(page.getByTestId("kveria-reader-bookmarks")).toBeVisible();
    await page
      .getByTestId("kveria-reader-bookmarks")
      .locator("button")
      .first()
      .click();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 1 / 2",
    );

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("4b. PDF reader renders pages on canvas, navigates, zooms, and avoids CSP or worker errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page, {
      pdfDocumentUrl: "/sample.pdf",
    });
    await completeOnboardingToQuickstart(page);

    await page
      .getByTestId("kveria-vault-explorer")
      .getByRole("button", { name: "kvcs-chronicles-ch1.cbz" })
      .click();
    const reader = page.getByTestId("kveria-multimodal-reader");
    await expect(reader).toBeVisible();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 1 / 3",
    );

    const canvas = page.getByTestId("kveria-reader-pdf-canvas");
    await expect(canvas).toBeVisible();
    await expect
      .poll(async () =>
        canvas.evaluate((element) => {
          const target = element as HTMLCanvasElement;
          return [target.width, target.height];
        }),
      )
      .toEqual([300, 400]);
    await expect
      .poll(async () =>
        canvas.evaluate((element) => {
          const target = element as HTMLCanvasElement;
          const context = target.getContext("2d");
          if (context === null) {
            return 0;
          }
          return context.getImageData(30, target.height - 30, 1, 1).data[3];
        }),
      )
      .toBeGreaterThan(0);

    await reader.getByRole("button", { name: "Next Page" }).click();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 2 / 3",
    );
    await expect
      .poll(async () =>
        canvas.evaluate((element) => {
          const target = element as HTMLCanvasElement;
          return [target.width, target.height];
        }),
      )
      .toEqual([600, 400]);

    await reader.getByRole("button", { name: "Zoom In" }).click();
    await expect(page.getByTestId("kveria-reader-zoom-reset")).toHaveText(
      "125%",
    );
    await expect
      .poll(async () =>
        canvas.evaluate((element) => {
          const target = element as HTMLCanvasElement;
          return [target.width, target.height];
        }),
      )
      .toEqual([750, 500]);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("4c. Ebook Reader opens normalized EPUB in Reader with metadata, TOC, images, chapter navigation, and keyboard controls", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const ebookDocument = {
      format: "epub",
      metadata: {
        title: "E2E Ebook",
        authors: ["Test Author"],
        language: "en",
        publisher: "Kveria Press",
      },
      chapters: [
        {
          id: "chapter-0",
          title: "Chapter One",
          blocks: [
            { id: "h1", kind: "heading", depth: 1, text: "Chapter One" },
            {
              id: "p1",
              kind: "paragraph",
              text: "First chapter paragraph 世界。",
            },
            {
              id: "img1",
              kind: "image",
              image: {
                src: `data:image/png;base64,${pngBase64}`,
                alt: "Sample illustration",
              },
            },
          ],
        },
        {
          id: "chapter-1",
          title: "Chapter Two",
          blocks: [
            { id: "h2", kind: "heading", depth: 1, text: "Chapter Two" },
            {
              id: "p2",
              kind: "paragraph",
              text: "Second chapter paragraph.",
            },
          ],
        },
      ],
      toc: [
        {
          id: "toc-0",
          label: "Chapter One",
          href: "ch1.xhtml",
          chapterIndex: 0,
        },
        {
          id: "toc-1",
          label: "Chapter Two",
          href: "ch2.xhtml",
          chapterIndex: 1,
        },
      ],
      tocFlat: [
        {
          id: "toc-0",
          label: "Chapter One",
          chapterIndex: 0,
          depth: 0,
        },
        {
          id: "toc-1",
          label: "Chapter Two",
          chapterIndex: 1,
          depth: 0,
        },
      ],
    };
    await installDeterministicKveriaBridge(page, { ebookDocument });
    await completeOnboardingToQuickstart(page);

    const explorer = page.getByTestId("kveria-vault-explorer");
    await explorer.getByRole("button", { name: "demo-novel.epub" }).click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-reader"),
    ).toHaveAttribute("aria-selected", "true");

    const reader = page.getByTestId("kveria-ebook-reader");
    await expect(reader).toBeVisible();
    await expect(page.getByTestId("kveria-multimodal-reader")).toHaveCount(0);
    await expect(page.getByTestId("kveria-ebook-title")).toHaveText(
      "E2E Ebook",
    );
    await expect(page.getByTestId("kveria-ebook-metadata")).toContainText(
      "Test Author",
    );
    await expect(page.getByTestId("kveria-ebook-metadata")).toContainText(
      "Kveria Press",
    );
    await expect(page.getByTestId("kveria-ebook-toc")).toContainText(
      "Chapter One",
    );
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 1 / 2",
    );
    await expect(page.getByTestId("kveria-ebook-content")).toContainText(
      "First chapter paragraph 世界。",
    );
    const image = page.getByTestId("kveria-ebook-image");
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute(
      "src",
      `data:image/png;base64,${pngBase64}`,
    );

    await reader.getByRole("button", { name: "Next Chapter" }).click();
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 2 / 2",
    );
    await expect(page.getByTestId("kveria-ebook-content")).toContainText(
      "Second chapter paragraph.",
    );
    await expect(
      reader.getByRole("button", { name: "Next Chapter" }),
    ).toBeDisabled();

    await page.getByTestId("kveria-ebook-toc-entry-toc-0").click();
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 1 / 2",
    );
    await reader.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 2 / 2",
    );
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 1 / 2",
    );

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("4d. Ebook Reader fails closed with localized DRM error UI for encrypted books", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page, {
      ebookErrorCode: "ENCRYPTED_DRM",
      ebookErrorMessage: "Encrypted EPUB DRM is not supported.",
    });
    await completeOnboardingToQuickstart(page);

    await page
      .getByTestId("kveria-vault-explorer")
      .getByRole("button", { name: "demo-novel.epub" })
      .click();
    const errorBox = page.getByTestId("kveria-ebook-error");
    await expect(errorBox).toBeVisible();
    await expect(errorBox).toContainText("encrypted or DRM-protected");
    await expect(page.getByTestId("kveria-multimodal-reader")).toHaveCount(0);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("4e. Ebook Reader fullscreen mode hides Kveria chrome, syncs native window fullscreen, keeps chapter navigation, and restores via Escape/F11 and toggle", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    const ebookDocument = {
      format: "epub",
      metadata: {
        title: "Fullscreen E2E Ebook",
        authors: ["Test Author"],
        language: "en",
      },
      chapters: [
        {
          id: "chapter-0",
          title: "Chapter One",
          blocks: [
            { id: "h1", kind: "heading", depth: 1, text: "Chapter One" },
            {
              id: "p1",
              kind: "paragraph",
              text: "Fullscreen chapter one paragraph.",
            },
          ],
        },
        {
          id: "chapter-1",
          title: "Chapter Two",
          blocks: [
            { id: "h2", kind: "heading", depth: 1, text: "Chapter Two" },
            {
              id: "p2",
              kind: "paragraph",
              text: "Fullscreen chapter two paragraph.",
            },
          ],
        },
      ],
      toc: [],
      tocFlat: [
        { id: "toc-0", label: "Chapter One", chapterIndex: 0, depth: 0 },
        { id: "toc-1", label: "Chapter Two", chapterIndex: 1, depth: 0 },
      ],
    };
    await installDeterministicKveriaBridge(page, {
      ebookDocument,
      initialNativeFullscreen: false,
    });
    await completeOnboardingToQuickstart(page);

    await page
      .getByTestId("kveria-vault-explorer")
      .getByRole("button", { name: "demo-novel.epub" })
      .click();
    const reader = page.getByTestId("kveria-ebook-reader");
    await expect(reader).toBeVisible();
    await page.getByTestId("kveria-ribbon-terminal").click();
    await expect(
      page.getByTestId("kveria-agent-terminal-drawer"),
    ).toBeVisible();
    const toggle = page.getByTestId("kveria-ebook-toggle-fullscreen");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(toggle).toHaveAttribute(
      "aria-label",
      "Enter fullscreen reading",
    );
    await toggle.click();

    const shell = page.getByTestId("kveria-workbench-shell");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "true");
    await expect(reader).toHaveAttribute("data-fullscreen", "true");
    await expect(
      page.getByTestId("kveria-reader-fullscreen-surface"),
    ).toBeVisible();
    await expect(page.getByTestId("kveria-frameless-titlebar")).toHaveCount(0);
    await expect(page.getByTestId("kveria-left-ribbon")).toHaveCount(0);
    await expect(page.getByTestId("kveria-vault-explorer")).toHaveCount(0);
    await expect(page.getByTestId("kveria-document-inspector")).toHaveCount(0);
    await expect(page.getByTestId("kveria-status-bar")).toHaveCount(0);
    await expect(page.getByTestId("kveria-agent-terminal-drawer")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("kveria-ebook-metadata")).toHaveCount(0);
    await expect(page.getByTestId("kveria-ebook-toc")).toHaveCount(0);
    await expect(page.getByTestId("kveria-ebook-title")).toHaveText(
      "Fullscreen E2E Ebook",
    );
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 1 / 2",
    );
    const toggleInFullscreen = page.getByTestId(
      "kveria-ebook-toggle-fullscreen",
    );
    await expect(toggleInFullscreen).toHaveAttribute("aria-pressed", "true");
    await expect(toggleInFullscreen).toHaveAttribute(
      "aria-label",
      "Exit fullscreen reading",
    );
    await expect(reader).toBeFocused();
    const box = await reader.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(1350);
    expect(box!.height).toBeGreaterThanOrEqual(950);

    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 2 / 2",
    );
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 1 / 2",
    );
    await reader.getByRole("button", { name: "Next Chapter" }).click();
    await expect(page.getByTestId("kveria-ebook-chapter-indicator")).toHaveText(
      "Chapter 2 / 2",
    );
    await expect(page.getByTestId("kveria-ebook-content")).toContainText(
      "Fullscreen chapter two paragraph.",
    );

    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "false");
    await expect(reader).toHaveAttribute("data-fullscreen", "false");
    await expect(page.getByTestId("kveria-frameless-titlebar")).toBeVisible();
    await expect(page.getByTestId("kveria-left-ribbon")).toBeVisible();
    await expect(page.getByTestId("kveria-vault-explorer")).toBeVisible();
    await expect(page.getByTestId("kveria-document-inspector")).toBeVisible();
    await expect(page.getByTestId("kveria-status-bar")).toBeVisible();
    await expect(
      page.getByTestId("kveria-agent-terminal-drawer"),
    ).toBeVisible();
    await expect(page.getByTestId("kveria-ebook-metadata")).toBeVisible();
    await expect(page.getByTestId("kveria-ebook-toc")).toBeVisible();
    await expect(
      page.getByTestId("kveria-ebook-toggle-fullscreen"),
    ).toBeFocused();

    // Scratchpad/tab-strip overlays are hidden in reader fullscreen too.
    await page.getByTestId("kveria-header-scratchpad-toggle").click();
    await expect(page.getByTestId("kveria-scratchpad-drawer")).toBeVisible();
    await page.keyboard.press("F11");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "true");
    await expect(reader).toHaveAttribute("data-fullscreen", "true");
    await expect(page.getByTestId("kveria-scratchpad-drawer")).toHaveCount(0);
    await expect(page.getByTestId("kveria-agent-terminal-drawer")).toHaveCount(
      0,
    );
    await page.keyboard.press("F11");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "false");
    await expect(reader).toHaveAttribute("data-fullscreen", "false");
    await expect(page.getByTestId("kveria-scratchpad-drawer")).toBeVisible();
    await expect(
      page.getByTestId("kveria-agent-terminal-drawer"),
    ).toBeVisible();

    // F11 on a non-reader tab toggles native window fullscreen without hiding chrome.
    await page.getByTestId("kveria-topbar-tab-tab-notes").click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-notes"),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("F11");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "false");
    await expect(page.getByTestId("kveria-frameless-titlebar")).toBeVisible();
    await expect(page.getByTestId("kveria-left-ribbon")).toBeVisible();
    await page.keyboard.press("F11");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "false");
    await expect(page.getByTestId("kveria-frameless-titlebar")).toBeVisible();

    const mockLog = await readMockLog(page);
    expect(
      mockLog.windowActions.filter((action) =>
        action.startsWith("fullscreen:"),
      ),
    ).toEqual([
      "fullscreen:true",
      "fullscreen:false",
      "fullscreen:true",
      "fullscreen:false",
      "fullscreen:true",
      "fullscreen:false",
    ]);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("4f. Multimodal Reader fullscreen hides its inspector, preserves page/zoom controls, and restores a pre-existing native fullscreen state", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page, {
      initialNativeFullscreen: true,
    });
    await completeOnboardingToQuickstart(page);

    await page
      .getByTestId("kveria-vault-explorer")
      .getByRole("button", { name: "kvcs-chronicles-ch1.cbz" })
      .click();
    const reader = page.getByTestId("kveria-multimodal-reader");
    await expect(reader).toBeVisible();
    await expect(page.getByTestId("kveria-reader-inspector")).toBeVisible();

    const toggle = page.getByTestId("kveria-reader-toggle-fullscreen");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    const shell = page.getByTestId("kveria-workbench-shell");
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "true");
    await expect(reader).toHaveAttribute("data-fullscreen", "true");
    await expect(page.getByTestId("kveria-reader-inspector")).toHaveCount(0);
    await expect(page.getByTestId("kveria-frameless-titlebar")).toHaveCount(0);
    await expect(page.getByTestId("kveria-left-ribbon")).toHaveCount(0);
    await expect(page.getByTestId("kveria-status-bar")).toHaveCount(0);
    await expect(page.getByTestId("kveria-reader-stage")).toBeVisible();

    await reader.getByRole("button", { name: "Next Page" }).click();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 2 / 2",
    );
    await reader.getByRole("button", { name: "Zoom In" }).click();
    await expect(page.getByTestId("kveria-reader-zoom-reset")).toHaveText(
      "125%",
    );

    const exitToggle = page.getByTestId("kveria-reader-toggle-fullscreen");
    await expect(exitToggle).toHaveAttribute("aria-pressed", "true");
    await expect(exitToggle).toHaveAttribute(
      "aria-label",
      "Exit fullscreen reading",
    );
    await exitToggle.click();
    await expect(shell).toHaveAttribute("data-reader-fullscreen", "false");
    await expect(reader).toHaveAttribute("data-fullscreen", "false");
    await expect(page.getByTestId("kveria-reader-inspector")).toBeVisible();
    await expect(page.getByTestId("kveria-frameless-titlebar")).toBeVisible();
    await expect(page.getByTestId("kveria-reader-page-indicator")).toHaveText(
      "Page 2 / 2",
    );
    await expect(page.getByTestId("kveria-reader-zoom-reset")).toHaveText(
      "125%",
    );
    await expect(
      page.getByTestId("kveria-reader-toggle-fullscreen"),
    ).toBeFocused();

    const mockLog = await readMockLog(page);
    const fullscreenActions = mockLog.windowActions.filter((action) =>
      action.startsWith("fullscreen:"),
    );
    expect(fullscreenActions).toEqual(["fullscreen:true", "fullscreen:true"]);
    expect(fullscreenActions).not.toContain("fullscreen:false");
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("5. Settings native <dialog> toggles Air-Gapped, runtime mode, .kvpkg import, Tokyo Night + zh-CN, persists across reload, and closes on Escape", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page, { persistProfile: true });
    await completeOnboardingToQuickstart(page);

    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    const isModal = await dialog.evaluate((el) => {
      const dlg = el as HTMLDialogElement;
      return dlg.open && dlg.matches(":modal");
    });
    expect(isModal).toBe(true);

    // Toggle Air-Gapped mode (Privacy section).
    await dialog.getByTestId("kveria-settings-nav-privacy").click();
    const airGapSwitch = dialog.getByRole("switch", {
      name: "Air-Gapped / Intranet-Only Mode",
    });
    await expect(airGapSwitch).toHaveAttribute("aria-checked", "false");
    await airGapSwitch.click();
    await expect(airGapSwitch).toHaveAttribute("aria-checked", "true");
    await expect(dialog.getByTestId("kveria-airgap-notice")).toBeVisible();
    await expect(page.getByTestId("kveria-header-airgap-badge")).toBeVisible();

    // Switch Built-in vs External ACP agent runtime.
    const runtimeSelect = dialog.getByLabel("Interactive Agent Runtime");
    await expect(runtimeSelect).toHaveValue("built-in");
    await runtimeSelect.selectOption("external-acp");
    await expect(runtimeSelect).toHaveValue("external-acp");

    // Toggle plugin switch and import local .kvpkg bundle (Plugins section).
    await dialog.getByTestId("kveria-settings-nav-plugins").click();
    const cbzSwitch = dialog.getByRole("switch", {
      name: "Toggle Plugin: CBZ & ComicInfo Reader",
    });
    await expect(cbzSwitch).toHaveAttribute("aria-checked", "true");
    await cbzSwitch.click();
    await expect(cbzSwitch).toHaveAttribute("aria-checked", "false");

    await dialog
      .getByLabel("Local .kvpkg bundle filename or path")
      .fill("comic-upscaler.kvpkg");
    await dialog.getByRole("button", { name: "Import Local .kvpkg" }).click();
    await expect(dialog.getByTestId("kveria-plugin-notice")).toContainText(
      "Local .kvpkg plugin bundle registered in sandboxed list.",
    );
    await expect(
      dialog.getByTestId("kveria-plugin-entry-local-comic-upscaler"),
    ).toBeVisible();

    // Pick Tokyo Night from the visual theme picker and switch Interface Language to zh-CN.
    await dialog.getByTestId("kveria-settings-nav-appearance").click();
    const themeGroup = dialog.getByRole("group", { name: "Color Theme" });
    await expect(themeGroup).toBeVisible();
    const tokyoNightCard = dialog.getByTestId(
      "kveria-theme-option-tokyo-night",
    );
    await expect(tokyoNightCard).toHaveAttribute("aria-pressed", "false");
    await tokyoNightCard.click();
    await expect(tokyoNightCard).toHaveAttribute("aria-pressed", "true");
    await expect(
      dialog.getByTestId("kveria-theme-option-light"),
    ).toHaveAttribute("aria-pressed", "false");
    await dialog.getByLabel("Interface Language").selectOption("zh-CN");
    await expect(
      dialog.getByRole("heading", { name: "工作台设置与插件管理" }),
    ).toBeVisible();
    await expect(page.locator('[data-theme="tokyo-night"]')).toHaveCount(1);

    // Escape closes native <dialog>.
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    const openAfterEscape = await dialog.evaluate(
      (el) => (el as HTMLDialogElement).open,
    );
    expect(openAfterEscape).toBe(false);

    // Verify Agents tab reflects External ACP and Air-Gapped state in zh-CN.
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Agent 终端监控");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("kveria-agents-panel")).toContainText(
      "external-acp",
    );

    const mockLog = await readMockLog(page);
    expect(mockLog.pluginInstalls).toHaveLength(1);
    expect(mockLog.pluginInstalls[0]?.bundlePath).toBe("comic-upscaler.kvpkg");
    expect(
      mockLog.profileUpdates.some((update) => update.theme === "tokyo-night"),
    ).toBe(true);

    // Reloading restores the persisted profile theme and pre-paint localStorage state.
    await page.reload();
    await expect(page.locator('[data-theme="tokyo-night"]')).toHaveCount(1);
    const persistedTheme = await page.evaluate(() =>
      localStorage.getItem("kveria.theme"),
    );
    expect(persistedTheme).toBe("tokyo-night");
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("6. Agent PTY Terminal drawer fails closed when locked, unlocks pty:spawn, mounts xterm in ShadowRoot, and closes cleanly", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // Collapsed by default.
    await expect(page.getByTestId("kveria-agent-terminal-drawer")).toHaveCount(
      0,
    );
    const toggleBtn = page.getByRole("button", { name: "Agent PTY Drawer" });
    await expect(toggleBtn).toHaveAttribute("aria-expanded", "false");

    await toggleBtn.click();
    const drawer = page.getByTestId("kveria-agent-terminal-drawer");
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByTestId("kveria-terminal-capability-badge"),
    ).toHaveAttribute("data-approved", "false");

    // Fail closed when locked.
    await drawer.getByTestId("kveria-terminal-start-button").click();
    await expect(drawer.getByTestId("kveria-terminal-banner")).toContainText(
      "Fail-closed: explicit pty:spawn capability approval is required",
    );
    await expect(drawer.getByTestId("kveria-terminal-viewport")).toHaveCount(0);

    // Unlock pty:spawn and start live @xterm/xterm session.
    await drawer.getByTestId("kveria-terminal-approve-toggle").click();
    await expect(
      drawer.getByTestId("kveria-terminal-capability-badge"),
    ).toHaveAttribute("data-approved", "true");

    await drawer.getByTestId("kveria-terminal-start-button").click();
    const viewport = drawer.getByTestId("kveria-terminal-viewport");
    await expect(viewport).toBeVisible();
    await expect(viewport.locator(".xterm")).toBeVisible();

    const shadowMetrics = await viewport.evaluate((host) => {
      const sr = host.shadowRoot;
      if (sr === null) {
        return null;
      }
      return {
        hasXterm: sr.querySelector(".xterm") !== null,
        adoptedStyleSheets: sr.adoptedStyleSheets.length,
        inlineStyleTags: sr.querySelectorAll("style").length,
        hostInlineStyleTags: document.querySelectorAll("style").length,
      };
    });
    expect(shadowMetrics).not.toBeNull();
    expect(shadowMetrics?.hasXterm).toBe(true);
    expect(shadowMetrics?.adoptedStyleSheets).toBeGreaterThanOrEqual(3);
    expect(shadowMetrics?.inlineStyleTags).toBe(0);
    expect(shadowMetrics?.hostInlineStyleTags).toBe(0);

    // Close session and hide drawer.
    await drawer.getByTestId("kveria-terminal-close-button").click();
    await expect(drawer.getByTestId("kveria-terminal-empty")).toBeVisible();
    await drawer.getByTestId("kveria-terminal-hide-button").click();
    await expect(page.getByTestId("kveria-agent-terminal-drawer")).toHaveCount(
      0,
    );

    const mockLog = await readMockLog(page);
    expect(mockLog.ptyOpens).toHaveLength(1);
    expect(mockLog.ptyCloses).toHaveLength(1);
    expect(mockLog.ptyApprovals.some((entry) => entry.approved)).toBe(true);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("7. satisfies WCAG 2.2 AA structural checks for landmarks, headings, keyboard tablist, and accessible names", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // Landmarks: frameless banner, navigation ribbon, complementary sidebar, main, status bar.
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByTestId("kveria-left-ribbon")).toBeVisible();
    await expect(
      page.getByRole("complementary", { name: "Vault Explorer" }),
    ).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByTestId("kveria-status-bar")).toBeVisible();

    // Heading hierarchy check (h1 present, no skipped heading levels).
    const headingLevels = await page.evaluate(() => {
      const headings = Array.from(
        document.querySelectorAll("h1, h2, h3, h4, h5, h6"),
      );
      return headings
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => Number(el.tagName.slice(1)));
    });
    expect(headingLevels.length).toBeGreaterThanOrEqual(2);
    expect(headingLevels).toContain(1);
    for (let i = 1; i < headingLevels.length; i += 1) {
      const prev = headingLevels[i - 1]!;
      const curr = headingLevels[i]!;
      expect(curr - prev).toBeLessThanOrEqual(1);
    }

    // WAI-ARIA unified tablist keyboard arrow navigation.
    await page.getByTestId("kveria-topbar-new-tab").click();
    const unifiedTabs = page
      .getByTestId("kveria-unified-tablist")
      .getByRole("tab");
    expect(await unifiedTabs.count()).toBeGreaterThanOrEqual(2);
    const notesTab = page.getByTestId("kveria-topbar-tab-tab-notes");
    await notesTab.click();
    await notesTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(unifiedTabs.nth(1)).toBeFocused();
    await expect(unifiedTabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(notesTab).toBeFocused();

    // Every visible interactive control has a non-empty accessible name.
    const unnamedControls = await page.evaluate(() => {
      const controls = Array.from(
        document.querySelectorAll(
          'button, input:not([type="file"]), select, [role="tab"], [role="switch"]',
        ),
      );
      const missing: string[] = [];
      for (const el of controls) {
        const htmlEl = el as HTMLElement;
        if (htmlEl.offsetParent === null) {
          continue;
        }
        const ariaLabel = htmlEl.getAttribute("aria-label")?.trim() ?? "";
        const labelledById = htmlEl.getAttribute("aria-labelledby")?.trim();
        const labelledByText =
          labelledById !== undefined && labelledById.length > 0
            ? (document.getElementById(labelledById)?.textContent?.trim() ?? "")
            : "";
        let labelForText = "";
        if (htmlEl.id.length > 0) {
          const assocLabel = document.querySelector(
            `label[for="${htmlEl.id}"]`,
          );
          labelForText = assocLabel?.textContent?.trim() ?? "";
        }
        const text = htmlEl.textContent?.trim() ?? "";
        if (
          ariaLabel.length === 0 &&
          labelledByText.length === 0 &&
          labelForText.length === 0 &&
          text.length === 0
        ) {
          missing.push(htmlEl.outerHTML.slice(0, 100));
        }
      }
      return missing;
    });
    expect(unnamedControls).toEqual([]);

    // Settings native <dialog> aria-labelledby points to an h1 and restores cleanly on Escape.
    const settingsBtn = page.getByRole("button", {
      name: "Settings & Plugins",
    });
    await settingsBtn.click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    const dialogLabelCheck = await dialog.evaluate((el) => {
      const labelledBy = el.getAttribute("aria-labelledby") ?? "";
      const heading = document.getElementById(labelledBy);
      return {
        tagName: el.tagName,
        labelledBy,
        headingTag: heading?.tagName ?? null,
        headingText: heading?.textContent?.trim() ?? "",
      };
    });
    expect(dialogLabelCheck.tagName).toBe("DIALOG");
    expect(dialogLabelCheck.headingTag).toBe("H1");
    expect(dialogLabelCheck.headingText.length).toBeGreaterThan(0);

    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("8. Material 3 accent/fonts, Command Palette Mod+Shift+P, New Note/Save, Hotkeys conflict, Right Inspector, and Hardware GPU pill work with zero CSP/console errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // 1) Command Palette opens via Mod+Shift+P and switches tab / executes actions.
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("QCCE Evidence");
    await page.keyboard.press("Enter");
    await expect(palette).not.toBeVisible();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-evidence"),
    ).toHaveAttribute("aria-selected", "true");

    // 2) Clickable status bar QCCE badge & Vim chip & Save & New Note.
    await page.getByTestId("kveria-topbar-tab-tab-notes").click();
    await page.getByTestId("kveria-header-qcce-badge").click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-evidence"),
    ).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("kveria-topbar-tab-tab-notes").click();

    await page.getByTestId("kveria-vim-badge").click();
    await expect(page.getByTestId("kveria-vim-badge")).toHaveText("VIM NORMAL");
    await page.getByTestId("kveria-vim-badge").click();
    await expect(page.getByTestId("kveria-vim-badge")).toHaveText("Standard");

    // Create New Note via VaultExplorer and Save via header button.
    const explorer = page.getByTestId("kveria-vault-explorer");
    await explorer.getByTestId("kveria-explorer-new-note").click();
    const createForm = explorer.getByTestId("kveria-explorer-create-form");
    await createForm.getByLabel("New note file name").fill("m3-design.md");
    await createForm.getByRole("button", { name: "Create" }).click();
    await expect(
      explorer.getByRole("button", { name: "m3-design.md" }),
    ).toBeVisible();
    const saveBtn = page.getByTestId("kveria-header-save-note");
    await expect(saveBtn).toHaveAttribute("data-dirty", "false");

    // 3) Right Document Inspector shows outline + properties and toggles cleanly.
    const inspector = page.getByTestId("kveria-document-inspector");
    await expect(inspector).toBeVisible();
    await inspector
      .getByTestId("kveria-document-inspector-tab-properties")
      .click();
    await expect(page.getByTestId("kveria-inspector-words")).toHaveText("2");
    await page.getByTestId("kveria-toggle-inspector").click();
    await expect(page.getByTestId("kveria-document-inspector")).toHaveCount(0);
    await page.getByTestId("kveria-toggle-inspector").click();
    await expect(page.getByTestId("kveria-document-inspector")).toBeVisible();

    // 4) Settings -> Hardware & Diagnostics shows live GPU status and toggles GPU acceleration.
    await page.getByTestId("kveria-ribbon-settings").click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-hardware").click();
    await expect(dialog.getByTestId("kveria-gpu-status-summary")).toBeVisible();
    await dialog.getByTestId("kveria-hardware-accel-switch").click();
    await expect(
      dialog.getByTestId("kveria-hardware-restart-hint"),
    ).toBeVisible();

    // 5) Material 3 accent seed & line numbers & custom editor font apply CSP-safely.
    await dialog.getByTestId("kveria-settings-nav-appearance").click();
    await dialog.getByTestId("kveria-accent-seed-emerald").click();
    await expect(page.locator('[data-accent="emerald"]')).toHaveCount(1);

    await dialog.getByTestId("kveria-settings-nav-editor").click();
    await dialog.getByTestId("kveria-switch-line-numbers").click();

    // 6) Hotkey conflict detection + Reset Defaults.
    await dialog.getByTestId("kveria-settings-nav-hotkeys").click();
    const quickOpenInput = dialog.locator(
      "#kveria-hotkey-workbench\\.quickOpen",
    );
    await quickOpenInput.fill("Mod+Shift+P");
    await quickOpenInput.press("Enter");
    await expect(
      dialog.getByTestId("kveria-hotkeys-conflict-banner"),
    ).toBeVisible();
    await dialog.getByTestId("kveria-hotkeys-reset").click();
    await expect(
      dialog.getByTestId("kveria-hotkeys-conflict-banner"),
    ).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    // Verify zero inline <style> tags were injected in document and line numbers mounted.
    const hostStyleCount = await page.evaluate(
      () => document.querySelectorAll("style").length,
    );
    expect(hostStyleCount).toBe(0);
    await expect(
      page.locator(".kveria-editor-viewport .cm-gutters"),
    ).toBeVisible();

    const mockLog = await readMockLog(page);
    expect(mockLog.profileUpdates.length).toBeGreaterThanOrEqual(2);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("9. WorkspaceCompositor supports bidirectional divider resize, horizontal/vertical splits, Floating pop-out + Dock Back, Scratchpad, and WM Settings with zero CSP/console errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // 1) Bidirectional sidebar & inspector divider resize via keyboard.
    const leftDivider = page.getByTestId("kveria-left-sidebar-divider");
    await expect(leftDivider).toBeVisible();
    const initialLeftVal = Number(
      (await leftDivider.getAttribute("aria-valuenow")) ?? "0",
    );
    await leftDivider.focus();
    await page.keyboard.press("Shift+ArrowRight");
    const widenedLeftVal = Number(
      (await leftDivider.getAttribute("aria-valuenow")) ?? "0",
    );
    expect(widenedLeftVal).toBeGreaterThan(initialLeftVal);

    const rightDivider = page.getByTestId("kveria-right-inspector-divider");
    await expect(rightDivider).toBeVisible();
    const initialRightVal = Number(
      (await rightDivider.getAttribute("aria-valuenow")) ?? "0",
    );
    await rightDivider.focus();
    await page.keyboard.press("ArrowLeft");
    const widenedRightVal = Number(
      (await rightDivider.getAttribute("aria-valuenow")) ?? "0",
    );
    expect(widenedRightVal).toBeGreaterThan(initialRightVal);

    // 2) Horizontal split (Split Right), resize split divider, then vertical split (Split Down).
    await expect(page.getByTestId("kveria-wm-leaf-leaf-1")).toBeVisible();
    await page.getByTestId("kveria-wm-split-right-leaf-1").click();
    await expect(page.getByTestId("kveria-wm-split-split-2")).toBeVisible();
    await expect(page.getByTestId("kveria-wm-leaf-leaf-3")).toBeVisible();

    const splitDivider = page.getByTestId("kveria-wm-split-divider-split-2");
    await expect(splitDivider).toHaveAttribute("aria-valuenow", "50");
    await splitDivider.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(splitDivider).toHaveAttribute("aria-valuenow", "60");

    await page.getByTestId("kveria-wm-split-down-leaf-3").click();
    await expect(page.getByTestId("kveria-wm-split-split-4")).toBeVisible();
    await expect(page.getByTestId("kveria-wm-leaf-leaf-5")).toBeVisible();

    // Zoom and restore leaf-5 cleanly.
    const zoomBtn = page.getByTestId("kveria-wm-zoom-leaf-5");
    await zoomBtn.click();
    await expect(page.getByTestId("kveria-wm-leaf-leaf-5")).toHaveAttribute(
      "data-zoomed",
      "true",
    );
    await zoomBtn.click();
    await expect(page.getByTestId("kveria-wm-split-split-2")).toBeVisible();

    // 3) Pop Out Floating + in-app floating window + Dock Back + WAI-ARIA leaf tablist keyboard nav.
    await page.getByTestId("kveria-wm-popout-leaf-5").click();
    const floatingWindow = page.getByTestId("kveria-floating-window");
    await expect(floatingWindow).toBeVisible();
    await floatingWindow.getByRole("button", { name: "Dock Back" }).click();
    await expect(page.getByTestId("kveria-floating-window")).toHaveCount(0);

    // Leaf tablist exposes valid role="tablist" -> role="tab" with ArrowRight/ArrowLeft roving focus.
    const leafTablist = page
      .getByTestId("kveria-wm-leaf-leaf-1")
      .getByRole("tablist", { name: "Pane tabs" });
    await expect(leafTablist).toBeVisible();
    const leafTabs = leafTablist.getByRole("tab");
    const leafTabCount = await leafTabs.count();
    expect(leafTabCount).toBeGreaterThanOrEqual(2);
    await leafTabs.first().click();
    await expect(leafTabs.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(leafTabs.nth(1)).toBeFocused();
    await expect(leafTabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Undo layout restores previous split state.
    await page.getByTestId("kveria-wm-undo-leaf-1").click();
    await expect(page.getByTestId("kveria-floating-window")).toBeVisible();
    await page
      .getByTestId("kveria-floating-window")
      .getByRole("button", { name: "Dock Back" })
      .click();
    await expect(page.getByTestId("kveria-floating-window")).toHaveCount(0);

    // 4) Scratchpad toggle via Top App Bar button & keyboard shortcut Alt+Shift+S.
    const scratchpadDrawer = page.getByTestId("kveria-scratchpad-drawer");
    await expect(scratchpadDrawer).toHaveAttribute("data-open", "false");
    await page.getByTestId("kveria-header-scratchpad-toggle").click();
    await expect(scratchpadDrawer).toHaveAttribute("data-open", "true");
    await expect(scratchpadDrawer).toBeVisible();
    await page.getByTestId("kveria-scratchpad-tab-scratch-agents").click();
    await expect(scratchpadDrawer).toContainText("Agent Multiplexer");
    await page.getByTestId("kveria-scratchpad-close").click();
    await expect(scratchpadDrawer).toHaveAttribute("data-open", "false");

    await page.keyboard.press("Alt+Shift+S");
    await expect(scratchpadDrawer).toHaveAttribute("data-open", "true");
    await page.keyboard.press("Alt+Shift+S");
    await expect(scratchpadDrawer).toHaveAttribute("data-open", "false");

    // 5) WM Settings under Hotkeys (Mod Key + Drag-to-Split toggle).
    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-hotkeys").click();
    const modSelect = dialog.getByTestId("kveria-wm-modkey-select");
    await expect(modSelect).toHaveValue("Alt");
    await modSelect.selectOption("Meta");
    await expect(modSelect).toHaveValue("Meta");
    const dragSwitch = dialog.getByTestId("kveria-switch-drag-to-dock");
    await expect(dragSwitch).toHaveAttribute("aria-checked", "true");
    await dragSwitch.click();
    await expect(dragSwitch).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    const hostStyleCount = await page.evaluate(
      () => document.querySelectorAll("style").length,
    );
    expect(hostStyleCount).toBe(0);

    const mockLog = await readMockLog(page);
    expect(mockLog.popouts).toHaveLength(1);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("10. Explorer Tree/Clusters/Graph modes, Notion customization, Profile Avatar, and Streamdown + TeX Reading Mode work with zero CSP/console errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // 1) Top App Bar Profile Avatar opens Settings -> Appearance and picks offline emoji via unicode-emoji-json.
    const headerAvatar = page.getByTestId("kveria-header-profile-avatar");
    await expect(headerAvatar).toBeVisible();
    await headerAvatar.click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    const avatarBlock = dialog.getByTestId("kveria-settings-avatar-block");
    await avatarBlock.getByTestId("kveria-emoji-search-input").fill("rocket");
    await avatarBlock.getByTestId("kveria-emoji-option-rocket").click();
    await expect(headerAvatar).toContainText("🚀");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    // 2) Tree mode Notion customization (emoji + accent tag) on quickstart-guide.md.
    const explorer = page.getByTestId("kveria-vault-explorer");
    const treeTab = explorer.getByTestId("kveria-explorer-mode-tree");
    await expect(treeTab).toHaveAttribute("aria-selected", "true");

    await explorer
      .getByTestId("kveria-explorer-row-note-quickstart-guide")
      .hover();
    await explorer
      .getByTestId("kveria-explorer-customize-note-quickstart-guide")
      .click();
    const itemPicker = explorer.getByTestId("kveria-item-customization-picker");
    await itemPicker.getByTestId("kveria-emoji-search-input").fill("brain");
    await itemPicker.getByTestId("kveria-emoji-option-brain").click();
    await itemPicker.getByTestId("kveria-picker-accent-emerald").click();
    const customizedRow = explorer.getByTestId(
      "kveria-explorer-row-note-quickstart-guide",
    );
    await expect(customizedRow).toContainText("🧠");
    await expect(customizedRow).toHaveAttribute("data-kveria-tint", "emerald");

    // 3) Clusters mode: create Virtual Group and assign notes & media across SourceRefs.
    const clustersTab = explorer.getByTestId("kveria-explorer-mode-clusters");
    await clustersTab.click();
    await expect(clustersTab).toHaveAttribute("aria-selected", "true");
    await explorer.getByTestId("kveria-clusters-new-group").click();
    await explorer
      .getByTestId("kveria-clusters-name-input")
      .fill("Cross Study");
    await explorer.getByTestId("kveria-clusters-create-submit").click();

    const groupCard = explorer.getByTestId("kveria-cluster-group-cross-study");
    await expect(groupCard).toBeVisible();
    await explorer
      .getByLabel("Assign to group: quickstart-note.md")
      .selectOption("cross-study");
    await explorer
      .getByLabel("Assign to group: kvcs-chronicles-ch1.cbz")
      .selectOption("cross-study");
    await expect(groupCard).toContainText("quickstart-note.md");
    await expect(groupCard).toContainText("kvcs-chronicles-ch1.cbz");

    // 4) Decluttered explorer check (no permanent dropzone, no Synced badges) + Full-Page 2D Knowledge Graph.
    await expect(explorer).not.toContainText("Synced");
    await expect(page.getByTestId("kveria-explorer-dropzone")).toHaveCount(0);
    await expect(
      explorer.getByTestId("kveria-explorer-mode-graph"),
    ).toHaveCount(0);

    await page.getByTestId("kveria-ribbon-graph").click();
    const graphPanel = page.getByTestId("kveria-vault-graph-view");
    await expect(graphPanel).toBeVisible();
    const graphCanvas = graphPanel.getByTestId("kveria-vault-graph-canvas");
    await expect(graphCanvas).toBeVisible();
    await expect(graphCanvas.locator("canvas")).toHaveCount(1);
    const graphSurfaceId = await getGraphSurfaceId(graphPanel);
    await waitForGraphSettled(page, graphSurfaceId);
    const initialGraphSnapshot = await getGraphSnapshot(page, graphPanel);
    expect(initialGraphSnapshot.canvas?.layerIds).toEqual(
      expect.arrayContaining([
        "background",
        "graph-clusters",
        "graph-edges",
        "graph-nodes",
        "graph-labels",
      ]),
    );
    expect(
      initialGraphSnapshot.canvas?.semanticNodes.some(
        (node) => node.id === "graph-node:item:note-quickstart-guide",
      ),
    ).toBe(true);
    await expect(graphPanel.getByTestId("kveria-graph-stats")).toContainText(
      "nodes",
    );
    await expect(graphPanel.getByTestId("kveria-graph-mode-3d")).toHaveCount(0);
    await expect(
      graphPanel.getByTestId("kveria-vault-graph-node-list"),
    ).toHaveCount(0);

    // Zoom & canvas left-drag node reposition/pin via hit-test coordinates.
    await graphPanel.getByTestId("kveria-graph-zoom-in").click();
    await expect(
      graphPanel.getByTestId("kveria-graph-zoom-value"),
    ).not.toHaveText("0%");
    const guideNode = graphPanel.getByTestId(
      "kveria-graph-node-item:note-quickstart-guide",
    );
    await expect(guideNode).toHaveCount(1);
    await waitForGraphSettled(page, graphSurfaceId);
    const guidePoint = await getGraphNodeClientPoint(
      page,
      graphPanel,
      "item:note-quickstart-guide",
    );
    const cx = guidePoint.x;
    const cy = guidePoint.y;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 28, cy + 16, { steps: 4 });
    await page.mouse.up();
    await expect(guideNode).toHaveAttribute("data-pinned", "true");
    const draggedSnapshot = await getGraphSnapshot(page, graphPanel);
    expect(
      draggedSnapshot.runtime.nodes.find(
        (node) => node.id === "item:note-quickstart-guide",
      )?.pinned,
    ).toBe(true);

    // Zero fake OS folder nodes; folders & FileGroups are semantic cluster hulls.
    await expect(
      graphPanel.getByTestId("kveria-graph-node-item:src-folder-notes"),
    ).toHaveCount(0);
    await expect(
      graphPanel.getByTestId("kveria-graph-cluster-group:cross-study"),
    ).toHaveCount(1);
    const clusterSnapshot = await getGraphSnapshot(page, graphPanel);
    expect(
      clusterSnapshot.runtime.clusters.some(
        (cluster) =>
          cluster.clusterId === "group:cross-study" &&
          cluster.kind === "file_group",
      ),
    ).toBe(true);

    // Layer toggles, progressive-disclosure As-of panel, and Local graph toggle work smoothly.
    await expect(graphPanel.getByTestId("kveria-graph-layer-l0")).toBeVisible();
    await expect(graphPanel.getByTestId("kveria-graph-layer-l1")).toBeVisible();
    await expect(
      graphPanel.getByTestId("kveria-graph-toggle-invalidated"),
    ).toBeVisible();
    await graphPanel.getByTestId("kveria-graph-asof-toggle").click();
    await expect(
      graphPanel.getByTestId("kveria-graph-asof-panel"),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(graphPanel.getByTestId("kveria-graph-asof-panel")).toHaveCount(
      0,
    );

    // Right-click evidence node hides Split/Popout/Customize/Group and keeps Open/Focus/Pin.
    const evidenceNode = graphPanel.getByTestId(
      "kveria-graph-node-evidence:ev-note-grounded-1",
    );
    await expect(evidenceNode).toHaveCount(1);
    await graphPanel.getByTestId("kveria-graph-fit").click();
    await waitForGraphSettled(page, graphSurfaceId);
    const evidencePoint = await getGraphNodeClientPoint(
      page,
      graphPanel,
      "evidence:ev-note-grounded-1",
    );
    await page.mouse.click(evidencePoint.x, evidencePoint.y, {
      button: "right",
    });
    const evidenceCtxMenu = graphPanel.getByTestId("kveria-graph-context-menu");
    await expect(evidenceCtxMenu).toBeVisible();
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-split-right"),
    ).toHaveCount(0);
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-split-down"),
    ).toHaveCount(0);
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-popout"),
    ).toHaveCount(0);
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-focus-neighbors"),
    ).toBeVisible();
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-pin"),
    ).toBeVisible();
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-customize"),
    ).toHaveCount(0);
    await expect(
      evidenceCtxMenu.getByTestId("kveria-graph-menu-add-group"),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(evidenceCtxMenu).toHaveCount(0);

    // Right-click note node context menu exposes all node actions.
    await graphPanel.getByTestId("kveria-graph-fit").click();
    await waitForGraphSettled(page, graphSurfaceId);
    const guideCtxPoint = await getGraphNodeClientPoint(
      page,
      graphPanel,
      "item:note-quickstart-guide",
    );
    await page.mouse.click(guideCtxPoint.x, guideCtxPoint.y, {
      button: "right",
    });
    const ctxMenu = graphPanel.getByTestId("kveria-graph-context-menu");
    await expect(ctxMenu).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-graph-menu-open-tab"),
    ).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-graph-menu-split-right"),
    ).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-graph-menu-split-down"),
    ).toBeVisible();
    await expect(ctxMenu.getByTestId("kveria-graph-menu-popout")).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-graph-menu-customize"),
    ).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-graph-menu-add-group"),
    ).toBeVisible();
    await ctxMenu.getByTestId("kveria-graph-menu-focus-neighbors").click();
    await expect(
      graphPanel.getByTestId("kveria-graph-clear-focus"),
    ).toBeVisible();
    await graphPanel.getByTestId("kveria-graph-clear-focus").click();

    // Left-click graph node opens target reader/note cleanly.
    await graphPanel.getByTestId("kveria-graph-fit").click();
    await waitForGraphSettled(page, graphSurfaceId);
    const mediaPoint = await getGraphNodeClientPoint(
      page,
      graphPanel,
      "item:media-kvcs-chronicles",
    );
    await page.mouse.click(mediaPoint.x, mediaPoint.y);
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-reader"),
    ).toHaveAttribute("aria-selected", "true");

    await page.getByTestId("kveria-ribbon-graph").click();
    await graphPanel.getByTestId("kveria-graph-fit").click();
    const reopenedSurfaceId = await getGraphSurfaceId(graphPanel);
    await waitForGraphSettled(page, reopenedSurfaceId);
    const reopenedGuidePoint = await getGraphNodeClientPoint(
      page,
      graphPanel,
      "item:note-quickstart-guide",
    );
    await page.mouse.click(reopenedGuidePoint.x, reopenedGuidePoint.y);
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-notes"),
    ).toHaveAttribute("aria-selected", "true");

    // Window controls (_ / [] / X) & unified tab strip (+ / x) open distinct tabs without colliding.
    await page.getByTestId("kveria-topbar-new-tab").click();
    await expect(
      page.getByRole("tab", { name: "Untitled-2.md" }),
    ).toBeVisible();
    await page.locator(".kveria-editor-viewport .cm-content").click();
    await page.keyboard.insertText("Tab two unique text");

    await page.getByTestId("kveria-topbar-new-tab").click();
    await expect(
      page.getByRole("tab", { name: "Untitled-3.md" }),
    ).toBeVisible();
    await page.locator(".kveria-editor-viewport .cm-content").click();
    await page.keyboard.insertText("Tab three unique text");

    await page.getByRole("tab", { name: "Untitled-2.md" }).click();
    await expect(
      page.locator(".kveria-editor-viewport .cm-content"),
    ).toContainText("Tab two unique text");

    const blankTabClose = page
      .locator('[data-testid^="kveria-topbar-close-tab-"]')
      .last();
    await blankTabClose.click();
    await page.getByTestId("kveria-topbar-tab-tab-notes").click();

    await page.getByTestId("kveria-window-minimize").click();
    await page.getByTestId("kveria-window-maximize").click();
    await expect(page.getByTestId("kveria-window-maximize")).toHaveAttribute(
      "aria-label",
      "Restore window",
    );
    await page.getByTestId("kveria-window-close").click();

    // 5) Reading Mode with Streamdown + @vectojs/tex math SVG <img> rendering.
    const cmContent = page.locator(".kveria-editor-viewport .cm-content");
    await cmContent.click();
    await page.keyboard.insertText(
      "\n\n# Math Reading\n\nInline $E = mc^2$ formula.\n\n$$\n\\frac{a}{b} = c\n$$\n",
    );
    await page.getByTestId("kveria-notes-reading-toggle").click();

    const readingView = page.getByTestId("kveria-streamdown-reading-view");
    await expect(readingView).toBeVisible();
    const inlineMathImg = readingView
      .getByTestId("kveria-tex-inline-img")
      .first();
    const blockMathImg = readingView
      .getByTestId("kveria-tex-block-img")
      .first();
    await expect(inlineMathImg).toBeVisible();
    await expect(blockMathImg).toBeVisible();
    expect(
      (await inlineMathImg.getAttribute("src"))?.startsWith(
        "data:image/svg+xml;charset=utf-8,",
      ),
    ).toBe(true);
    expect(
      (await blockMathImg.getAttribute("src"))?.startsWith(
        "data:image/svg+xml;charset=utf-8,",
      ),
    ).toBe(true);

    // Exit Reading Mode back to Live Preview cleanly.
    await page.getByTestId("kveria-reading-exit-button").click();
    await expect(page.locator(".kveria-editor-viewport")).toBeVisible();

    const hostStyleCount = await page.evaluate(
      () => document.querySelectorAll("style").length,
    );
    expect(hostStyleCount).toBe(0);

    const mockLog = await readMockLog(page);
    expect(mockLog.profileUpdates.length).toBeGreaterThanOrEqual(4);
    expect(mockLog.windowActions).toEqual([
      "minimize",
      "toggleMaximize",
      "close",
    ]);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("7. KVR-0054: Ctrl+K Ask Vault QCCE Evidence Search, L0 banner, Option 4A filter popover, K-5 jump, and AI handoff", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // Open Unified Search in QCCE (Ask Vault) mode via Ctrl+K and verify QCCE input focus.
    await page.keyboard.press("Control+k");
    const searchDialog = page.getByTestId("kveria-vault-grep-dialog");
    await expect(searchDialog).toBeVisible();
    await expect(searchDialog).toHaveAttribute("data-search-tier", "qcce");
    await expect(
      searchDialog.getByTestId("kveria-qcce-query-input"),
    ).toBeFocused();

    // Verify $0 Local Query badge and default collapsed Option 4A filter popover.
    await expect(
      searchDialog.getByTestId("kveria-qcce-local-cost-badge"),
    ).toContainText("$0 · Local Query");
    const filterToggle = searchDialog.getByTestId("kveria-qcce-filter-toggle");
    await expect(filterToggle).toHaveAttribute("aria-expanded", "false");
    await expect(
      searchDialog.getByTestId("kveria-qcce-filter-popover"),
    ).toHaveCount(0);

    // Open progressive-disclosure filter popover, verify Escape closes popover without closing outer dialog.
    await filterToggle.click();
    await expect(filterToggle).toHaveAttribute("aria-expanded", "true");
    const filterPopover = searchDialog.getByTestId(
      "kveria-qcce-filter-popover",
    );
    await expect(filterPopover).toBeVisible();
    await expect(filterPopover).toContainText("Point in time (As-of)");
    await expect(filterPopover).toContainText("Max results");
    await expect(
      filterPopover.getByTestId("kveria-qcce-max-cards-input"),
    ).toHaveValue("20");
    await filterPopover.getByTestId("kveria-qcce-as-of-input").focus();
    await page.keyboard.press("Escape");
    await expect(filterToggle).toHaveAttribute("aria-expanded", "false");
    await expect(searchDialog).toBeVisible();

    // Re-open filter popover and click Apply.
    await filterToggle.click();
    await expect(filterPopover).toBeVisible();
    await filterPopover.getByTestId("kveria-qcce-filter-apply").click();
    await expect(filterToggle).toHaveAttribute("aria-expanded", "false");

    // Run local QCCE query and verify honest L0 fallback banner + ranked K-5 card.
    await searchDialog
      .getByTestId("kveria-qcce-query-input")
      .fill("exact UTF-8 offsets");
    await searchDialog.getByTestId("kveria-qcce-query-submit").click();
    await expect(
      searchDialog.getByTestId("kveria-qcce-l0-banner"),
    ).toContainText("Keyword match only (semantic graph not extracted yet)");

    // Click-to-jump onto exact K-5 span inside the editor.
    await searchDialog
      .getByRole("button", { name: /Jump to Source:/ })
      .first()
      .click();
    await expect(searchDialog).not.toBeVisible();
    await expect(
      page.locator(".kveria-editor-viewport .cm-kv-k5-highlight"),
    ).toHaveCount(1);

    // Re-open via Evidence tab and verify Synthesize with AI hands off to Agents without auto-calling LLM.
    await page.getByTestId("kveria-header-qcce-badge").click();
    const inspector = page.getByTestId("kveria-evidence-inspector");
    await expect(inspector).toBeVisible();
    await inspector.getByTestId("kveria-qcce-synthesize-button").click();

    const synthesisQueue = page.getByTestId("kveria-agents-synthesis-queue");
    await expect(synthesisQueue).toBeVisible();
    await expect(synthesisQueue).toContainText(
      "Prepared Evidence Synthesis Prompt",
    );
    await expect(synthesisQueue).toContainText(
      "No model was called automatically",
    );

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("8. KVR-0055: Map Folders on This Device consolidated <dialog> maps local folder, keeps heavy media offline, and reopens on demand", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await page.addInitScript(() => {
      const mountStates = new Map<
        string,
        {
          readonly sourceRefId: string;
          readonly label: string;
          readonly manifestRootUri: string;
          readonly state:
            "resolved" | "unmapped" | "offline_on_device" | "missing_on_disk";
          readonly origin:
            | "vault-relative"
            | "local-override"
            | "manifest"
            | "offline-override";
          readonly resolvedPath?: string;
          readonly override?: {
            readonly localRootUriOrPath?: string;
            readonly offlineOnDevice?: boolean;
            readonly updatedAt: string;
          };
        }
      >([
        [
          "notes",
          {
            sourceRefId: "notes",
            label: "Synced Notes",
            manifestRootUri: "./notes",
            state: "resolved",
            origin: "vault-relative",
            resolvedPath: "/vault/portable/notes",
          },
        ],
        [
          "win-media",
          {
            sourceRefId: "win-media",
            label: "Manga Archive",
            manifestRootUri: "D:\\Library\\Manga",
            state: "unmapped",
            origin: "manifest",
          },
        ],
        [
          "nas-pdfs",
          {
            sourceRefId: "nas-pdfs",
            label: "NAS PDFs",
            manifestRootUri: "ext://nas/pdfs",
            state: "missing_on_disk",
            origin: "manifest",
          },
        ],
      ]);

      const buildReport = () => {
        const sources = Array.from(mountStates.values());
        const unresolvedSources = sources.filter(
          (s) => s.state === "unmapped" || s.state === "missing_on_disk",
        );
        const offlineSources = sources.filter(
          (s) => s.state === "offline_on_device",
        );
        return {
          vaultId: "portable-vault",
          vaultBaseDir: "/vault/portable",
          mountsFilePath: "/state/vault-mounts.json",
          sources,
          resolvedCount: sources.filter((s) => s.state === "resolved").length,
          unmappedCount: sources.filter((s) => s.state === "unmapped").length,
          offlineOnDeviceCount: offlineSources.length,
          missingOnDiskCount: sources.filter(
            (s) => s.state === "missing_on_disk",
          ).length,
          needsMapping: unresolvedSources.length > 0,
          unresolvedCount: unresolvedSources.length,
          unresolvedSources,
          offlineSources,
        };
      };

      const manifest = {
        schemaVersion: 1,
        id: "portable-vault",
        name: "Portable Vault",
        createdAt: "2026-12-14T18:00:00.000Z",
        relocationHint: "prompt",
        defaultTargetSourceId: "notes",
        sources: [
          {
            id: "notes",
            label: "Synced Notes",
            rootUri: "./notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
          {
            id: "win-media",
            label: "Manga Archive",
            rootUri: "D:\\Library\\Manga",
            includeGlobs: ["**/*"],
            excludeGlobs: [],
            access: "read-only",
          },
          {
            id: "nas-pdfs",
            label: "NAS PDFs",
            rootUri: "ext://nas/pdfs",
            includeGlobs: ["**/*.pdf"],
            excludeGlobs: [],
            access: "read-only",
          },
        ],
      };

      (window as unknown as { kveria?: unknown }).kveria = {
        getProfile() {
          return Promise.resolve({
            profile: {
              schemaVersion: 1,
              id: "default",
              locale: "en",
              theme: "light",
              vimPreviewEnabled: false,
              keymapOverrides: {},
              recentVaultIds: ["portable-vault"],
              createdAt: "2026-12-14T18:00:00.000Z",
            },
            activeVault: {
              manifest,
              manifestPath: "/vault/portable/portable-vault.vault.jsonc",
              mountReport: buildReport(),
            },
            paths: { profilesDir: "/config/profiles" },
            isFirstLaunch: false,
          });
        },
        getVaultMountStatus() {
          return Promise.resolve(buildReport());
        },
        openDialogPath() {
          return Promise.resolve({
            canceled: false,
            filePaths: ["/local/device/manga"],
          });
        },
        setVaultMountOverride(request: {
          readonly sourceRefId: string;
          readonly localRootUriOrPath?: string;
          readonly offlineOnDevice?: boolean;
        }) {
          const prev = mountStates.get(request.sourceRefId);
          if (prev !== undefined) {
            if (request.offlineOnDevice === true) {
              mountStates.set(request.sourceRefId, {
                ...prev,
                state: "offline_on_device",
                origin: "offline-override",
                resolvedPath: undefined,
                override: {
                  offlineOnDevice: true,
                  updatedAt: "2026-12-14T18:05:00.000Z",
                },
              });
            } else if (request.localRootUriOrPath !== undefined) {
              mountStates.set(request.sourceRefId, {
                ...prev,
                state: "resolved",
                origin: "local-override",
                resolvedPath: request.localRootUriOrPath,
                override: {
                  localRootUriOrPath: request.localRootUriOrPath,
                  updatedAt: "2026-12-14T18:05:00.000Z",
                },
              });
            }
          }
          const mountReport = buildReport();
          return Promise.resolve({
            vaultId: "portable-vault",
            sourceRefId: request.sourceRefId,
            mountsFilePath: "/state/vault-mounts.json",
            cleared: false,
            mountReport,
          });
        },
        scanVaultTree() {
          const winMedia = mountStates.get("win-media")!;
          const nasPdfs = mountStates.get("nas-pdfs")!;
          const nodes = [
            {
              id: "src-notes",
              parentId: null,
              name: "Synced Notes",
              path: "/vault/portable/notes",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              expanded: true,
              children: [
                {
                  id: "note-synced",
                  parentId: "src-notes",
                  name: "overview.md",
                  path: "/vault/portable/notes/overview.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "notes",
                },
              ],
            },
            {
              id: "src-win-media",
              parentId: null,
              name: "Manga Archive",
              path: winMedia.resolvedPath ?? "D:\\Library\\Manga",
              kind: "folder",
              status: winMedia.state === "resolved" ? "synced" : "missing",
              sourceRefId: "win-media",
              expanded: winMedia.state === "resolved",
              children:
                winMedia.state === "resolved"
                  ? [
                      {
                        id: "media-vol1",
                        parentId: "src-win-media",
                        name: "vol-01.cbz",
                        path: "/local/device/manga/vol-01.cbz",
                        kind: "media",
                        status: "synced",
                        sourceRefId: "win-media",
                      },
                    ]
                  : [],
            },
            {
              id: "src-nas-pdfs",
              parentId: null,
              name: "NAS PDFs",
              path: "ext://nas/pdfs",
              kind: "folder",
              status:
                nasPdfs.state === "offline_on_device" ? "offline" : "missing",
              sourceRefId: "nas-pdfs",
              expanded: false,
              children: [],
            },
          ];
          return Promise.resolve({
            vaultId: "portable-vault",
            nodes,
            mountReport: buildReport(),
          });
        },
        readNote(request: { readonly filePath: string }) {
          return Promise.resolve({
            vaultId: "portable-vault",
            filePath: request.filePath,
            content:
              "# Synced Overview\n\nNotes stay readable while NAS PDFs stay offline.\n",
            byteSize: 64,
            mtimeMs: 1700000000000,
          });
        },
        listPlugins() {
          return Promise.resolve({
            profileId: "default",
            vaultId: "portable-vault",
            globalPluginsEnabled: true,
            airGapped: false,
            plugins: [],
          });
        },
      };
    });

    await page.goto("/");

    // Single consolidated modal dialog opens automatically with BOTH unresolved sources.
    const mapDialog = page.getByTestId("kveria-map-folders-dialog");
    await expect(mapDialog).toBeVisible();
    await expect(mapDialog).toHaveCount(1);
    await expect(
      mapDialog.getByTestId("kveria-map-folder-row-win-media"),
    ).toBeVisible();
    await expect(
      mapDialog.getByTestId("kveria-map-folder-row-nas-pdfs"),
    ).toBeVisible();

    // Locate local folder for win-media -> updates Explorer immediately, keeps dialog open for remaining source.
    await mapDialog.getByTestId("kveria-map-locate-win-media").click();
    await expect(mapDialog).toBeVisible();
    await expect(
      mapDialog.getByTestId("kveria-map-folder-state-win-media"),
    ).toContainText("Mapped on this device");

    // Keep nas-pdfs offline on this device -> all unresolved sources handled, dialog closes calmly.
    await mapDialog.getByTestId("kveria-map-offline-nas-pdfs").click();
    await expect(mapDialog).not.toBeVisible();

    // Explorer shows newly mounted vol-01.cbz, calm "Offline on this device" pill, and status bar shows Vault Ready.
    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(explorer).toContainText("vol-01.cbz");
    await expect(explorer).toContainText("Offline on this device");
    await expect(page.getByTestId("kveria-status-vault-health")).toContainText(
      "Vault Ready",
    );

    // Reopen dialog on demand via Explorer's Device Folders button and close via Escape.
    await explorer.getByTestId("kveria-explorer-map-folders").click();
    await expect(mapDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(mapDialog).not.toBeVisible();

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("9. KVR-0056: context-aware New Note/File/Folder, Quick Untitled + inline rename, Read-Only folder attach, placement toggle, File Group auto-membership, and glob warning", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    const explorer = page.getByTestId("kveria-vault-explorer");

    // 1) Quick Untitled auto-increments (Untitled.md) and opens inline tree rename.
    await explorer.getByTestId("kveria-explorer-new-note").click();
    await explorer.getByTestId("kveria-explorer-quick-untitled").click();
    const renameInput = explorer.getByTestId(
      "kveria-explorer-inline-rename-input",
    );
    await expect(renameInput).toBeVisible();
    await expect(renameInput).toHaveValue("Untitled.md");

    // Empty rename shows validation alert without committing; Escape cancels back to Untitled.md.
    await renameInput.fill("");
    await renameInput.press("Enter");
    await expect(
      explorer.getByTestId("kveria-explorer-inline-rename-error"),
    ).toBeVisible();
    await renameInput.press("Escape");
    await expect(renameInput).toHaveCount(0);
    await expect(
      explorer.getByRole("button", { name: "Untitled.md" }),
    ).toBeVisible();

    // Create a second Quick Untitled -> Untitled 1.md, then rename inline via Enter.
    await explorer.getByTestId("kveria-explorer-new-note").click();
    await explorer.getByTestId("kveria-explorer-quick-untitled").click();
    const renameInput2 = explorer.getByTestId(
      "kveria-explorer-inline-rename-input",
    );
    await expect(renameInput2).toHaveValue("Untitled 1.md");
    await renameInput2.fill("design-decisions.md");
    await renameInput2.press("Enter");
    await expect(
      explorer.getByRole("button", { name: "design-decisions.md" }),
    ).toBeVisible();

    // 2) Generic New File... (.json) preserves extension and surfaces glob visibility warning banner.
    await explorer.getByTestId("kveria-explorer-new-file").click();
    const createForm = explorer.getByTestId("kveria-explorer-create-form");
    await createForm
      .getByLabel("New file name (any extension)")
      .fill("schema.json");
    await createForm.getByRole("button", { name: "Create" }).click();
    await expect(
      explorer.getByRole("button", { name: "schema.json" }),
    ).toBeVisible();
    const warningBanner = explorer.getByTestId(
      "kveria-creation-warning-banner",
    );
    await expect(warningBanner).toBeVisible();
    await expect(warningBanner).toContainText("schema.json");
    await explorer.getByTestId("kveria-creation-warning-dismiss").click();
    await expect(warningBanner).toHaveCount(0);

    // 3) Attach external folder with Read-Only access policy -> shows Read-Only badge and falls back on create.
    await explorer.getByTestId("kveria-explorer-add-source").click();
    const attachForm = explorer.getByTestId("kveria-explorer-manual-form");
    await expect(
      attachForm.getByTestId("kveria-attach-access-read-write"),
    ).toBeChecked();
    await attachForm.getByTestId("kveria-attach-access-read-only").check();
    await attachForm
      .getByLabel("Folder or file path to link")
      .fill("$KVERIA_VAULT_PATH/external-specs/");
    await attachForm.getByRole("button", { name: "Link to Vault" }).click();
    await expect(
      explorer.getByTestId("kveria-explorer-readonly-badge-src-external-specs"),
    ).toBeVisible();

    // Creating a note while Read-Only source is active falls back to Vault Home and surfaces notice.
    await explorer.getByTestId("kveria-explorer-new-note").click();
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByLabel("New note file name")
      .fill("ro-fallback-note.md");
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByRole("button", { name: "Create" })
      .click();
    await expect(
      explorer.getByTestId("kveria-creation-warning-banner"),
    ).toContainText("ro-fallback-note.md");

    // 4) Placement toggle syncs between Explorer and SettingsDialog -> Editor & Files.
    const placementSelect = explorer.getByTestId(
      "kveria-explorer-placement-select",
    );
    await expect(placementSelect).toHaveValue("active-folder");
    await placementSelect.selectOption("always-default");
    await expect(placementSelect).toHaveValue("always-default");

    await page.getByTestId("kveria-ribbon-settings").click();
    const settingsDialog = page.getByTestId("kveria-settings-dialog");
    await settingsDialog.getByTestId("kveria-settings-nav-editor").click();
    await expect(
      settingsDialog.getByTestId("kveria-settings-placement-always-default"),
    ).toBeChecked();
    await settingsDialog
      .getByTestId("kveria-settings-placement-active-folder")
      .check();
    await page.keyboard.press("Escape");
    await expect(placementSelect).toHaveValue("active-folder");

    // 5) Virtual File Group auto-membership in Groups view.
    await explorer.getByTestId("kveria-explorer-mode-clusters").click();
    await explorer.getByTestId("kveria-clusters-new-group").click();
    await explorer
      .getByTestId("kveria-clusters-name-input")
      .fill("Architecture");
    await explorer.getByTestId("kveria-clusters-create-submit").click();
    const groupCard = explorer.getByTestId("kveria-cluster-group-architecture");
    await expect(groupCard).toBeVisible();
    await explorer.getByTestId("kveria-cluster-new-note-architecture").click();
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByLabel("New note file name")
      .fill("adr-001.md");
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByRole("button", { name: "Create" })
      .click();
    await expect(groupCard).toContainText("adr-001.md");

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("10. KVR-0058: pasted image saves to ./assets/, configures attachment settings, and runs non-destructive unused-attachments scan", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    // Focus CodeMirror content inside shadow DOM and dispatch a clipboard paste with a PNG file.
    const cmContent = page.locator(".kveria-editor-viewport .cm-content");
    await cmContent.click();

    await page.evaluate(() => {
      const viewport = document.querySelector(".kveria-editor-viewport");
      const root = viewport?.shadowRoot ?? viewport;
      const contentEl = root?.querySelector(".cm-content");
      if (contentEl === null || contentEl === undefined) {
        throw new Error("Missing .cm-content element");
      }
      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
        0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      ]);
      const file = new File([pngBytes], "image.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      contentEl.dispatchEvent(pasteEvent);
    });

    // Verify pasted attachment appears in Vault Explorer and live-preview/source text.
    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(explorer).toContainText("img-");

    // Open Settings -> Editor & Files, toggle attachment settings, and run non-destructive scan.
    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const settingsDialog = page.getByTestId("kveria-settings-dialog");
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByTestId("kveria-settings-nav-editor").click();

    const modeSelect = settingsDialog.getByTestId(
      "kveria-attachment-storage-mode-select",
    );
    await expect(modeSelect).toHaveValue("relative-assets");
    await modeSelect.selectOption("same-folder");
    await expect(modeSelect).toHaveValue("same-folder");

    const compressSwitch = settingsDialog.getByTestId(
      "kveria-switch-compress-oversized-images",
    );
    await expect(compressSwitch).toHaveAttribute("aria-checked", "false");
    await compressSwitch.click();
    await expect(compressSwitch).toHaveAttribute("aria-checked", "true");

    await settingsDialog
      .getByTestId("kveria-find-unused-attachments-button")
      .click();
    const reportBox = settingsDialog.getByTestId(
      "kveria-unused-attachments-report",
    );
    await expect(reportBox).toBeVisible();
    await expect(reportBox).toContainText("1 attachments");

    await settingsDialog.getByRole("button", { name: "Close" }).click();
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("11. KVR-0061: Panel-WM Agent Chat streams TeX, resolves inline approvals, jumps to citations, branches via /fork, hands off QCCE, and pops out", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);

    await page.addInitScript(() => {
      const listeners = new Set<(event: Record<string, unknown>) => void>();
      const resolvedApprovals: Array<Record<string, unknown>> = [];
      let runSeq = 0;

      const hostWindow = window as unknown as {
        kveria?: Record<string, unknown>;
        __kveriaAgentApprovals?: Array<Record<string, unknown>>;
      };
      hostWindow.__kveriaAgentApprovals = resolvedApprovals;
      const bridge = hostWindow.kveria;
      if (bridge === undefined) {
        return;
      }

      bridge.onAgentEvent = (
        listener: (event: Record<string, unknown>) => void,
      ) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      };

      const emit = (event: Record<string, unknown>): void => {
        for (const fn of listeners) {
          fn(event);
        }
      };

      bridge.listAgentSessions = () =>
        Promise.resolve({
          vaultId: "quickstart",
          sessions: [],
        });

      bridge.startAgentRun = (req: {
        readonly sessionId?: string;
        readonly question: string;
      }) => {
        runSeq += 1;
        const runId = `run-e2e-${runSeq}`;
        const sessionId = req.sessionId ?? "sess-main";
        const now = "2026-12-15T06:30:00.000Z";

        queueMicrotask(() => {
          emit({
            type: "turn_start",
            runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            questionPreview: req.question.slice(0, 64),
            providerId: "builtin-local",
            model: "qwen2.5-coder",
            timestamp: now,
          });
          emit({
            type: "cost_estimate",
            runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            costEstimate: {
              tier: "local-free",
              displayBadge: "$0.00 (Local / Intranet)",
              estimatedInputTokens: 320,
              estimatedOutputTokens: 1024,
              estimatedMinUsd: 0,
              estimatedWorstCaseUsd: 0,
            },
            timestamp: now,
          });
          emit({
            type: "thinking_delta",
            runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            delta: "Verifying K-5 span before proposing note update.",
            ephemeral: true,
            timestamp: now,
          });
          emit({
            type: "tool_call",
            runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            toolCall: {
              id: `tc-${runSeq}`,
              name: "vault_write_note",
              argumentsJson: '{"relativePath":"notes/summary.md"}',
            },
            step: 1,
            timestamp: now,
          });
          emit({
            type: "approval_required",
            runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            approval: {
              approvalId: `apr-${runSeq}`,
              turnId: 1,
              operationKind: "vault_write",
              capability: "vault:write",
              toolCallId: `tc-${runSeq}`,
              toolName: "vault_write_note",
              summary: "Write synthesis summary to notes/summary.md",
              target: "notes/summary.md",
            },
            timestamp: now,
          });
        });

        return Promise.resolve({
          runId,
          sessionId,
          vaultId: "quickstart",
          status: "running",
          startedAt: now,
        });
      };

      bridge.resolveAgentApproval = (req: {
        readonly runId: string;
        readonly approvalId: string;
        readonly decision: string;
      }) => {
        resolvedApprovals.push(req);
        const now = "2026-12-15T06:30:02.000Z";
        const sessionId = "sess-main";
        const tcId = req.approvalId.replace("apr-", "tc-");
        queueMicrotask(() => {
          emit({
            type: "tool_result",
            runId: req.runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            toolCallId: tcId,
            toolName: "vault_write_note",
            status: "ok",
            outputPreview: "Wrote notes/summary.md",
            durationMs: 7,
            timestamp: now,
          });
          emit({
            type: "text_delta",
            runId: req.runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            delta: "Verified exact K-5 offsets and quadratic bound $E = mc^2$.",
            timestamp: now,
          });
          emit({
            type: "citations",
            runId: req.runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            evidenceCards: [
              {
                id: "ev-note-grounded-1",
                sourceId:
                  "$KVERIA_VAULT_PATH/quickstart/notes/quickstart-note.md",
                commitSeq: 1,
                startOffset: 48,
                endOffset: 67,
                quoteHash: "",
                excerpt: "exact UTF-8 offsets",
                score: 1,
                viaNeighborExpansion: false,
              },
            ],
            timestamp: now,
          });
          emit({
            type: "usage_actual",
            runId: req.runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            usage: {
              promptTokens: 310,
              completionTokens: 48,
              totalTokens: 358,
            },
            estimatedActualUsd: 0,
            cumulativeSessionUsd: 0,
            timestamp: now,
          });
          emit({
            type: "turn_end",
            runId: req.runId,
            vaultId: "quickstart",
            sessionId,
            turnId: 1,
            answer:
              "Verified exact K-5 offsets and quadratic bound $E = mc^2$.",
            degradedToL0Fts5: false,
            toolLoopSteps: 1,
            zone1Sha256: "e2e-sha",
            zone1CacheHit: true,
            timestamp: now,
          });
        });
        return Promise.resolve({
          runId: req.runId,
          approvalId: req.approvalId,
          decision: req.decision,
          resolved: true,
        });
      };

      bridge.cancelAgentRun = (req: { readonly runId: string }) =>
        Promise.resolve({ runId: req.runId, cancelled: true });
    });

    await completeOnboardingToQuickstart(page);

    // 1) Hand off from Evidence Inspector -> Agent Chat Panel with synthesis context chips.
    await page.getByTestId("kveria-header-qcce-badge").click();
    const evidenceInspector = page.getByTestId("kveria-evidence-inspector");
    await expect(evidenceInspector).toBeVisible();
    await evidenceInspector
      .getByTestId("kveria-qcce-synthesize-button")
      .click();

    const agentPanel = page.getByTestId("kveria-agents-panel").first();
    await expect(agentPanel).toBeVisible();
    await expect(
      agentPanel.getByTestId("kveria-agents-synthesis-queue"),
    ).toBeVisible();
    await expect(
      agentPanel.getByTestId("kveria-agent-composer-cost"),
    ).toContainText("Est.");

    // 2) Send prompt -> synthesis context clears, approval_required renders inline.
    const composer = agentPanel.getByTestId("kveria-agent-composer-input");
    await composer.fill("Summarize grounded offsets");
    await agentPanel.getByTestId("kveria-agent-send-button").click();
    await expect(
      agentPanel.getByTestId("kveria-agents-synthesis-queue"),
    ).toHaveCount(0);

    const approvalCard = agentPanel.getByTestId("kveria-agent-approval-apr-1");
    await expect(approvalCard).toBeVisible();
    await agentPanel
      .getByTestId("kveria-agent-approval-approve-once-apr-1")
      .click();

    await expect(
      agentPanel.getByTestId("kveria-agent-approval-resolved-apr-1"),
    ).toBeVisible();
    await expect(agentPanel.getByTestId("kveria-agent-thinking")).toBeVisible();
    await expect(
      agentPanel.getByTestId("kveria-agent-tool-call-tc-1"),
    ).toContainText("Done");
    await expect(agentPanel.getByTestId("kveria-tex-inline-img")).toBeVisible();
    await expect(
      agentPanel.getByTestId("kveria-agent-turn-usage-actual"),
    ).toContainText("358");

    // 3) Click citation jump -> switches to Notes and highlights K-5 span.
    await agentPanel
      .getByTestId("kveria-agent-citation-jump-ev-note-grounded-1")
      .click();
    await expect(
      page.locator(".kveria-editor-viewport .cm-kv-k5-highlight"),
    ).toHaveCount(1);

    // 4) Return to Agents via Command Palette, type `/` -> navigate to `/fork` -> Enter branches side-by-side!
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Agent Multiplexer");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("kveria-agents-panel")).toHaveCount(1);

    const activeComposer = page
      .getByTestId("kveria-agents-panel")
      .first()
      .getByTestId("kveria-agent-composer-input");
    await activeComposer.click();
    await activeComposer.fill("/");
    const slashMenu = page.getByTestId("kveria-agent-slash-menu");
    await expect(slashMenu).toBeVisible();
    // `/session` is index 0; ArrowDown moves to `/fork` (index 1); Enter executes `/fork`!
    await activeComposer.press("ArrowDown");
    await expect(
      slashMenu.getByTestId("kveria-agent-slash-option-fork"),
    ).toHaveAttribute("aria-selected", "true");
    await activeComposer.press("Enter");

    // Side-by-side split now renders 2 Agent Chat panels!
    await expect(page.getByTestId("kveria-agents-panel")).toHaveCount(2);
    await expect(page.getByTestId("kveria-agent-forked-badge")).toBeVisible();

    // 5) Pop out a Panel-WM leaf containing Agent Chat into an in-app floating window preserving transcript.
    const popoutBtn = page
      .locator('[data-testid^="kveria-wm-popout-"]')
      .first();
    await popoutBtn.click();
    const floatingWindow = page.getByTestId("kveria-floating-window");
    await expect(floatingWindow).toBeVisible();
    await expect(
      floatingWindow.getByTestId("kveria-agents-panel"),
    ).toBeVisible();

    const approvalsCount = await page.evaluate(() => {
      const win = window as unknown as {
        readonly __kveriaAgentApprovals?: ReadonlyArray<unknown>;
      };
      return win.__kveriaAgentApprovals?.length ?? 0;
    });
    expect(approvalsCount).toBe(1);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("12. KVR-0057: distinct Explorer removal verbs (Ungroup vs Detach vs Trash), Cross-SourceRef Move/Copy dialog, link-update policy, and link-update toast", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    const explorer = page.getByTestId("kveria-vault-explorer");

    // 1) Create notes & a non-empty folder, plus attach a second RW source and a RO source.
    await explorer.getByTestId("kveria-explorer-new-note").click();
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByLabel("New note file name")
      .fill("alpha.md");
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByRole("button", { name: "Create" })
      .click();
    await expect(
      explorer.getByRole("button", { name: "alpha.md" }),
    ).toBeVisible();

    await explorer.getByTestId("kveria-explorer-new-note").click();
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByLabel("New note file name")
      .fill("beta.md");
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByRole("button", { name: "Create" })
      .click();
    await expect(
      explorer.getByRole("button", { name: "beta.md" }),
    ).toBeVisible();

    // Attach external Read-Write folder ("projects") and Read-Only folder ("archive-ro")
    await explorer.getByTestId("kveria-explorer-add-source").click();
    const attachForm = explorer.getByTestId("kveria-explorer-manual-form");
    await attachForm
      .getByLabel("Folder or file path to link")
      .fill("$KVERIA_VAULT_PATH/projects/");
    await attachForm.getByRole("button", { name: "Link to Vault" }).click();
    await expect(
      explorer.getByTestId("kveria-explorer-row-src-projects"),
    ).toBeVisible();

    await explorer.getByTestId("kveria-explorer-add-source").click();
    await attachForm.getByTestId("kveria-attach-access-read-only").check();
    await attachForm
      .getByLabel("Folder or file path to link")
      .fill("$KVERIA_VAULT_PATH/archive-ro/");
    await attachForm.getByRole("button", { name: "Link to Vault" }).click();
    await expect(
      explorer.getByTestId("kveria-explorer-row-src-archive-ro"),
    ).toBeVisible();

    // 2) Root SourceRef folder context menu shows "Detach Folder from Vault" (NOT Move to Trash).
    await explorer.getByTestId("kveria-explorer-more-src-archive-ro").click();
    const ctxMenu = explorer.getByTestId("kveria-explorer-context-menu");
    await expect(ctxMenu).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-context-action-detach"),
    ).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-context-action-trash"),
    ).toHaveCount(0);
    await ctxMenu.getByTestId("kveria-context-action-detach").click();

    const detachDialog = page.getByTestId("kveria-detach-confirm-dialog");
    await expect(detachDialog).toBeVisible();
    await expect(detachDialog).toContainText("remain completely untouched");
    await detachDialog.getByTestId("kveria-detach-confirm-btn").click();
    await expect(detachDialog).toHaveCount(0);
    await expect(
      explorer.getByTestId("kveria-explorer-row-src-archive-ro"),
    ).toHaveCount(0);

    // 3) Virtual File Group view shows "Remove from File Group" without deleting file from Tree.
    await explorer.getByTestId("kveria-explorer-mode-clusters").click();
    await explorer.getByTestId("kveria-clusters-new-group").click();
    await explorer.getByTestId("kveria-clusters-name-input").fill("Reading");
    await explorer.getByTestId("kveria-clusters-create-submit").click();
    const readingGroup = explorer.getByTestId("kveria-cluster-group-reading");
    await expect(readingGroup).toBeVisible();

    const assignSelect = explorer.getByLabel("Assign to group: alpha.md");
    await assignSelect.selectOption("reading");
    await expect(readingGroup).toContainText("alpha.md");

    // Right-click member in File Group -> "Remove from File Group"
    await readingGroup
      .getByRole("button", { name: "alpha.md", exact: true })
      .click({ button: "right" });
    await expect(ctxMenu).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-context-action-ungroup"),
    ).toBeVisible();
    await expect(
      ctxMenu.getByTestId("kveria-context-action-trash"),
    ).toHaveCount(0);
    await ctxMenu.getByTestId("kveria-context-action-ungroup").click();
    await expect(readingGroup).not.toContainText("alpha.md");

    // alpha.md is still in Tree view!
    await explorer.getByTestId("kveria-explorer-mode-tree").click();
    await expect(
      explorer.getByTestId("kveria-explorer-clusters-panel"),
    ).toHaveCount(0);
    const alphaBtn = explorer.getByRole("button", {
      name: "alpha.md",
      exact: true,
    });
    await expect(alphaBtn).toBeVisible();

    // 4) Move to Trash removes tracked file from Tree.
    const alphaNodeId = await alphaBtn.getAttribute("data-explorer-node-id");
    expect(alphaNodeId).toBeTruthy();
    await explorer.getByTestId(`kveria-explorer-more-${alphaNodeId}`).click();
    await expect(
      ctxMenu.getByTestId("kveria-context-action-trash"),
    ).toBeEnabled();
    await ctxMenu.getByTestId("kveria-context-action-trash").click();
    await expect(
      explorer.getByRole("button", { name: "alpha.md" }),
    ).toHaveCount(0);

    // 5) Non-empty folder triggers confirmation dialog before Trash.
    await explorer.getByTestId("kveria-explorer-new-folder").click();
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByLabel("New folder name")
      .fill("pack");
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByRole("button", { name: "Create" })
      .click();
    const packBtn = explorer.getByRole("button", { name: "pack", exact: true });
    await expect(packBtn).toBeVisible();
    const packNodeId = await packBtn.getAttribute("data-explorer-node-id");
    await packBtn.click();
    await explorer.getByTestId("kveria-explorer-new-note").click();
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByLabel("New note file name")
      .fill("inside-pack.md");
    await explorer
      .getByTestId("kveria-explorer-create-form")
      .getByRole("button", { name: "Create" })
      .click();
    await expect(
      explorer.getByRole("button", { name: "inside-pack.md" }),
    ).toBeVisible();

    await explorer.getByTestId(`kveria-explorer-more-${packNodeId}`).click();
    await ctxMenu.getByTestId("kveria-context-action-trash").click();
    const trashDialog = page.getByTestId("kveria-trash-confirm-dialog");
    await expect(trashDialog).toBeVisible();
    await expect(trashDialog).toContainText("1 item(s)");
    await trashDialog.getByTestId("kveria-trash-confirm-btn").click();
    await expect(trashDialog).toHaveCount(0);
    await expect(
      explorer.getByRole("button", { name: "pack", exact: true }),
    ).toHaveCount(0);

    // 6) Cross-SourceRef Drag-and-Drop opens Move / Copy / Cancel dialog.
    const betaBtn = explorer.getByRole("button", {
      name: "beta.md",
      exact: true,
    });
    const projectsRow = explorer.getByTestId(
      "kveria-explorer-row-src-projects",
    );
    await betaBtn.dragTo(projectsRow);
    const crossMoveDialog = page.getByTestId("kveria-cross-source-move-dialog");
    await expect(crossMoveDialog).toBeVisible();
    await expect(
      crossMoveDialog.getByTestId("kveria-cross-source-move-btn"),
    ).toBeEnabled();
    await crossMoveDialog.getByTestId("kveria-cross-source-copy-btn").click();
    await expect(crossMoveDialog).toHaveCount(0);
    // Copied beta.md now appears twice (in Quickstart source and in Projects source)!
    await expect(
      explorer.getByRole("button", { name: "beta.md", exact: true }),
    ).toHaveCount(2);

    // 7) Settings -> Editor & Files exposes linkUpdatePolicy selector.
    await page.getByTestId("kveria-ribbon-settings").click();
    const settingsDialog = page.getByTestId("kveria-settings-dialog");
    await settingsDialog.getByTestId("kveria-settings-nav-editor").click();
    const linkPolicySelect = settingsDialog.getByTestId(
      "kveria-settings-link-policy-select",
    );
    await expect(linkPolicySelect).toHaveValue("always");
    await linkPolicySelect.selectOption("ask");
    await expect(linkPolicySelect).toHaveValue("ask");
    await page.keyboard.press("Escape");

    // 8) Link-update toast renders updated file/link summary + read-only skip notice and closes cleanly.
    await page.evaluate(() => {
      const w = window as unknown as { kveria?: Record<string, unknown> };
      w.kveria = {
        ...(w.kveria ?? {}),
        renameVaultItem: (req: {
          readonly itemPath: string;
          readonly newName: string;
        }) =>
          Promise.resolve({
            ok: true,
            vaultId: "quickstart",
            oldPath: req.itemPath,
            newPath: req.itemPath.replace(/[^/\\]+$/, req.newName),
            sourceRefId: "primary-notes",
            relativePath: req.newName,
            isDirectory: false,
            rewrittenLinksCount: 3,
            rewrittenFiles: 2,
            skippedReadOnlyCount: 1,
          }),
      };
    });
    const firstBetaBtn = explorer
      .getByRole("button", { name: "beta.md", exact: true })
      .first();
    const firstBetaId = await firstBetaBtn.getAttribute(
      "data-explorer-node-id",
    );
    await explorer.getByTestId(`kveria-explorer-more-${firstBetaId}`).click();
    await ctxMenu.getByTestId("kveria-context-action-rename").click();
    const inlineInput = explorer.getByTestId(
      "kveria-explorer-inline-rename-input",
    );
    await inlineInput.fill("beta-renamed.md");
    await inlineInput.press("Enter");

    const toast = page.getByTestId("kveria-link-update-toast");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(
      "Updated 3 incoming link(s) across 2 file(s).",
    );
    await expect(
      toast.getByTestId("kveria-link-update-toast-readonly"),
    ).toContainText("1 link(s) inside Read-Only folders");
    await page.keyboard.press("Escape");
    await expect(toast).toHaveCount(0);

    // Trigger another toast from the copied beta.md to verify explicit close button dismissal.
    const secondBetaBtn = explorer
      .getByRole("button", { name: "beta.md", exact: true })
      .last();
    const secondBetaId = await secondBetaBtn.getAttribute(
      "data-explorer-node-id",
    );
    await explorer.getByTestId(`kveria-explorer-more-${secondBetaId}`).click();
    await ctxMenu.getByTestId("kveria-context-action-rename").click();
    const secondRenameInput = explorer.getByTestId(
      "kveria-explorer-inline-rename-input",
    );
    await secondRenameInput.fill("beta-closed.md");
    await secondRenameInput.press("Enter");
    await expect(toast).toBeVisible();
    await toast.getByTestId("kveria-link-update-toast-close").click();
    await expect(toast).toHaveCount(0);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("13. KVR-0059: external clean hot-reload preserves CodeMirror cursor/scroll, dirty 4-action conflict banner, and deleted-tab Save back / Close", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);

    await page.addInitScript(() => {
      const extListeners = new Set<(event: Record<string, unknown>) => void>();
      const initialLines = Array.from(
        { length: 60 },
        (_, idx) => `Line ${idx + 1}: Quickstart deterministic scroll anchor`,
      ).join("\n");
      const files = new Map<string, { content: string; sha256: string }>([
        [
          "/mock-vault/notes/quickstart-note.md",
          {
            content: `# Quickstart Note\n${initialLines}\n`,
            sha256: "sha-v1",
          },
        ],
        [
          "/mock-vault/notes/second-note.md",
          {
            content: "# Second Note\nSibling tab content.\n",
            sha256: "sha-second-1",
          },
        ],
      ]);

      let shaSeq = 1;
      const nextSha = (tag: string): string => {
        shaSeq += 1;
        return `sha-${tag}-${shaSeq}`;
      };

      const host = window as unknown as {
        kveria?: Record<string, unknown>;
        __kveriaExternalSim?: {
          setDiskFile: (path: string, content: string) => string;
          deleteDiskFile: (path: string) => void;
          emitExternalChange: (event: Record<string, unknown>) => void;
          readDiskFile: (path: string) => string | null;
        };
      };
      const bridge = host.kveria;
      if (bridge === undefined) {
        return;
      }

      const quickstartManifest = {
        schemaVersion: 1,
        id: "quickstart",
        name: "Quickstart Vault",
        createdAt: "2026-12-15T08:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/mock-vault/notes",
            access: "read-write",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      };

      bridge.completeOnboarding = (input: {
        readonly locale: "en" | "zh-CN";
        readonly theme: "system" | "light" | "dark";
        readonly createQuickstart: boolean;
      }) =>
        Promise.resolve({
          paths: { profilesDir: "/mock-config/profiles" },
          profile: {
            schemaVersion: 1,
            id: "default",
            locale: input.locale,
            theme: input.theme,
            vimPreviewEnabled: false,
            recentVaultIds: input.createQuickstart ? ["quickstart"] : [],
            providers: [],
            keymapOverrides: {},
          },
          quickstartVault: input.createQuickstart ? quickstartManifest : null,
        });

      bridge.createQuickstartVault = () =>
        Promise.resolve({
          manifest: quickstartManifest,
          manifestPath: "/mock-vault/quickstart.vault.jsonc",
        });

      bridge.scanVaultTree = () => {
        const children = [...files.keys()].sort().map((filePath) => {
          const name = filePath.split("/").pop() ?? "note.md";
          return {
            id: `node:notes:${name}`,
            parentId: "source:notes",
            name,
            path: filePath,
            kind: "note",
            status: "synced",
            sourceRefId: "notes",
            access: "read-write",
          };
        });
        return Promise.resolve({
          vaultId: "quickstart",
          nodes: [
            {
              id: "source:notes",
              parentId: null,
              name: "Notes",
              path: "/mock-vault/notes",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              expanded: true,
              children,
            },
          ],
        });
      };

      bridge.readNote = (req: { readonly filePath: string }) => {
        const entry = files.get(req.filePath);
        if (entry === undefined) {
          return Promise.reject(
            Object.assign(new Error(`Note not found: ${req.filePath}`), {
              code: "FILE_NOT_FOUND",
            }),
          );
        }
        return Promise.resolve({
          vaultId: "quickstart",
          filePath: req.filePath,
          content: entry.content,
          byteSize: entry.content.length,
          mtimeMs: Date.now(),
          sha256: entry.sha256,
        });
      };

      bridge.saveNote = (req: {
        readonly filePath: string;
        readonly content: string;
        readonly expectedSha256?: string;
      }) => {
        const existing = files.get(req.filePath);
        if (req.expectedSha256 !== undefined) {
          if (existing === undefined) {
            return Promise.resolve({
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "file_missing",
              vaultId: "quickstart",
              filePath: req.filePath,
              currentSha256: null,
              diskExists: false,
              reconciled: false,
            });
          }
          if (existing.sha256 !== req.expectedSha256) {
            return Promise.resolve({
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "hash_mismatch",
              vaultId: "quickstart",
              filePath: req.filePath,
              currentSha256: existing.sha256,
              diskExists: true,
              reconciled: false,
            });
          }
        }
        const sha = nextSha("save");
        files.set(req.filePath, { content: req.content, sha256: sha });
        return Promise.resolve({
          ok: true,
          conflict: false,
          vaultId: "quickstart",
          filePath: req.filePath,
          byteSize: req.content.length,
          sha256: sha,
          reconciled: true,
        });
      };

      bridge.createNote = (req: {
        readonly parentDir?: string;
        readonly fileName: string;
        readonly content?: string;
      }) => {
        const dir = req.parentDir ?? "/mock-vault/notes";
        const filePath = `${dir}/${req.fileName}`;
        const content = req.content ?? "";
        files.set(filePath, { content, sha256: nextSha("create") });
        return Promise.resolve({
          vaultId: "quickstart",
          filePath,
          sourceRefId: "notes",
          relativePath: req.fileName,
        });
      };

      bridge.onVaultExternalChange = (
        listener: (event: Record<string, unknown>) => void,
      ) => {
        extListeners.add(listener);
        return () => {
          extListeners.delete(listener);
        };
      };

      host.__kveriaExternalSim = {
        setDiskFile(path, content) {
          const sha = nextSha("ext");
          files.set(path, { content, sha256: sha });
          return sha;
        },
        deleteDiskFile(path) {
          files.delete(path);
        },
        emitExternalChange(event) {
          for (const listener of extListeners) {
            listener(event);
          }
        },
        readDiskFile(path) {
          return files.get(path)?.content ?? null;
        },
      };
    });

    await completeOnboardingToQuickstart(page);

    // 1) Move cursor mid-document and scroll editor down, then trigger clean external reload.
    const cmContent = page.locator(".kveria-editor-viewport .cm-content");
    await cmContent.click();
    await cmContent.press("Control+Home");
    for (let i = 0; i < 8; i += 1) {
      await cmContent.press("ArrowDown");
    }
    for (let i = 0; i < 5; i += 1) {
      await cmContent.press("ArrowRight");
    }
    const cursorOffsetBefore = await page
      .getByTestId("kveria-k5-offset")
      .innerText();
    expect(cursorOffsetBefore).not.toMatch(/:\s*0$/);

    const beforeMetrics = await page.evaluate(() => {
      const viewport = document.querySelector(".kveria-editor-viewport");
      let scroller: HTMLElement | null = viewport?.parentElement ?? null;
      while (
        scroller !== null &&
        scroller.scrollHeight <= scroller.clientHeight
      ) {
        scroller = scroller.parentElement;
      }
      if (scroller === null) {
        throw new Error("Missing scrollable container around MarkdownEditor");
      }
      scroller.scrollTop = 120;
      return {
        scrollTop: scroller.scrollTop,
      };
    });
    expect(beforeMetrics.scrollTop).toBeGreaterThan(0);

    await page.evaluate(() => {
      const sim = (
        window as unknown as {
          __kveriaExternalSim?: {
            setDiskFile: (path: string, content: string) => string;
            emitExternalChange: (event: Record<string, unknown>) => void;
          };
        }
      ).__kveriaExternalSim;
      if (!sim) {
        throw new Error("Missing __kveriaExternalSim");
      }
      const lines = Array.from(
        { length: 60 },
        (_, idx) => `Line ${idx + 1}: Quickstart deterministic scroll anchor`,
      );
      lines[55] = "Line 56: Appended externally from disk";
      sim.setDiskFile(
        "/mock-vault/notes/quickstart-note.md",
        `# Quickstart Note\n${lines.join("\n")}\n`,
      );
      sim.emitExternalChange({
        vaultId: "quickstart",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "quickstart-note.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 1,
            lastTimestampMs: 1,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:05:00.000Z",
      });
    });

    await expect(page.getByTestId("kveria-note-sync-notice")).toContainText(
      "Reloaded from disk",
    );
    await expect(page.getByTestId("kveria-header-save-note")).toHaveAttribute(
      "data-dirty",
      "false",
    );
    const afterReloadMetrics = await page.evaluate(() => {
      const viewport = document.querySelector(".kveria-editor-viewport");
      const root = viewport?.shadowRoot ?? viewport;
      let scroller: HTMLElement | null = viewport?.parentElement ?? null;
      while (
        scroller !== null &&
        scroller.scrollHeight <= scroller.clientHeight
      ) {
        scroller = scroller.parentElement;
      }
      const docText = root?.querySelector(".cm-content")?.textContent ?? "";
      return {
        scrollTop: scroller?.scrollTop ?? 0,
        hasExternalLine: docText.includes(
          "Line 56: Appended externally from disk",
        ),
      };
    });
    expect(afterReloadMetrics.hasExternalLine).toBe(true);
    expect(afterReloadMetrics.scrollTop).toBeGreaterThanOrEqual(80);
    await expect(page.getByTestId("kveria-k5-offset")).toHaveText(
      cursorOffsetBefore,
    );

    // 2) Dirty edit + external change -> 4-action conflict banner (Diff, Save as copy, Overwrite, Reload).
    await cmContent.press("End");
    await cmContent.type(" LOCAL-EDIT");
    await expect(page.getByTestId("kveria-header-save-note")).toHaveAttribute(
      "data-dirty",
      "true",
    );

    await page.evaluate(() => {
      const sim = (
        window as unknown as {
          __kveriaExternalSim: {
            setDiskFile: (path: string, content: string) => string;
            emitExternalChange: (event: Record<string, unknown>) => void;
          };
        }
      ).__kveriaExternalSim;
      sim.setDiskFile(
        "/mock-vault/notes/quickstart-note.md",
        "# Quickstart Note\nDisk conflicting content\n",
      );
      sim.emitExternalChange({
        vaultId: "quickstart",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "quickstart-note.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 2,
            lastTimestampMs: 2,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:06:00.000Z",
      });
    });

    const conflictBanner = page.getByTestId("kveria-note-conflict-banner");
    await expect(conflictBanner).toBeVisible();
    await conflictBanner.getByTestId("kveria-conflict-action-diff").click();
    const diffView = conflictBanner.getByTestId("kveria-conflict-diff-view");
    await expect(diffView).toBeVisible();
    await expect(diffView).toContainText("Disk conflicting content");

    // Test Save as copy -> creates quickstart-note.conflict.md cleanly.
    await conflictBanner
      .getByTestId("kveria-conflict-action-save-copy")
      .click();
    await expect(page.getByTestId("kveria-note-sync-notice")).toContainText(
      "quickstart-note.conflict.md",
    );

    // Trigger another dirty conflict on quickstart-note.md -> test Overwrite disk, then another -> Reload from disk.
    await page
      .getByTestId("kveria-vault-explorer")
      .getByText("quickstart-note.md")
      .first()
      .click();
    await cmContent.click();
    await cmContent.type(" OVERWRITE-ME");
    await page.evaluate(() => {
      const sim = (
        window as unknown as {
          __kveriaExternalSim: {
            setDiskFile: (path: string, content: string) => string;
            emitExternalChange: (event: Record<string, unknown>) => void;
          };
        }
      ).__kveriaExternalSim;
      sim.setDiskFile(
        "/mock-vault/notes/quickstart-note.md",
        "# Quickstart Note\nDisk before overwrite\n",
      );
      sim.emitExternalChange({
        vaultId: "quickstart",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "quickstart-note.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 3,
            lastTimestampMs: 3,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:07:00.000Z",
      });
    });
    await expect(conflictBanner).toBeVisible();
    await conflictBanner
      .getByTestId("kveria-conflict-action-overwrite")
      .click();
    await expect(conflictBanner).toHaveCount(0);
    const savedDiskText = await page.evaluate(() =>
      (
        window as unknown as {
          __kveriaExternalSim: {
            readDiskFile: (path: string) => string | null;
          };
        }
      ).__kveriaExternalSim.readDiskFile(
        "/mock-vault/notes/quickstart-note.md",
      ),
    );
    expect(savedDiskText).toContain("OVERWRITE-ME");

    // Trigger dirty conflict and resolve via Reload from disk.
    await cmContent.click();
    await cmContent.type(" DISCARD-ON-RELOAD");
    await page.evaluate(() => {
      const sim = (
        window as unknown as {
          __kveriaExternalSim: {
            setDiskFile: (path: string, content: string) => string;
            emitExternalChange: (event: Record<string, unknown>) => void;
          };
        }
      ).__kveriaExternalSim;
      sim.setDiskFile(
        "/mock-vault/notes/quickstart-note.md",
        "# Quickstart Note\nReloaded OVERWRITE-ME baseline\n",
      );
      sim.emitExternalChange({
        vaultId: "quickstart",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "quickstart-note.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 4,
            lastTimestampMs: 4,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:07:30.000Z",
      });
    });
    await expect(conflictBanner).toBeVisible();
    await conflictBanner.getByTestId("kveria-conflict-action-reload").click();
    await expect(conflictBanner).toHaveCount(0);
    await expect(page.getByTestId("kveria-header-save-note")).toHaveAttribute(
      "data-dirty",
      "false",
    );
    await expect(cmContent).toContainText("Reloaded OVERWRITE-ME baseline");

    // 3) External deletion -> keeps tab alive with [Save back to disk] and [Close].
    await page.evaluate(() => {
      const sim = (
        window as unknown as {
          __kveriaExternalSim: {
            deleteDiskFile: (path: string) => void;
            emitExternalChange: (event: Record<string, unknown>) => void;
          };
        }
      ).__kveriaExternalSim;
      sim.deleteDiskFile("/mock-vault/notes/quickstart-note.md");
      sim.emitExternalChange({
        vaultId: "quickstart",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "quickstart-note.md",
            action: "removed",
            osFileId: null,
            firstTimestampMs: 4,
            lastTimestampMs: 4,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:08:00.000Z",
      });
    });

    const deletedBanner = page.getByTestId("kveria-note-deleted-banner");
    await expect(deletedBanner).toBeVisible();
    await deletedBanner.getByTestId("kveria-note-deleted-save-back").click();
    await expect(deletedBanner).toHaveCount(0);
    const restoredDiskText = await page.evaluate(() =>
      (
        window as unknown as {
          __kveriaExternalSim: {
            readDiskFile: (path: string) => string | null;
          };
        }
      ).__kveriaExternalSim.readDiskFile(
        "/mock-vault/notes/quickstart-note.md",
      ),
    );
    expect(restoredDiskText).toContain("OVERWRITE-ME");

    // Delete again and click [Close].
    await page.evaluate(() => {
      const sim = (
        window as unknown as {
          __kveriaExternalSim: {
            deleteDiskFile: (path: string) => void;
            emitExternalChange: (event: Record<string, unknown>) => void;
          };
        }
      ).__kveriaExternalSim;
      sim.deleteDiskFile("/mock-vault/notes/quickstart-note.md");
      sim.emitExternalChange({
        vaultId: "quickstart",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "quickstart-note.md",
            action: "removed",
            osFileId: null,
            firstTimestampMs: 5,
            lastTimestampMs: 5,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:09:00.000Z",
      });
    });
    await expect(deletedBanner).toBeVisible();
    await deletedBanner.getByTestId("kveria-note-deleted-close").click();
    await expect(deletedBanner).toHaveCount(0);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0052 renders FileViewer/CustomPanel replacement, error retry, fallback shortcut, and plugin LlmProvider selector with zero console/CSP errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);

    await page.addInitScript(() => {
      const host = window as unknown as {
        kveria?: Record<string, unknown>;
      };
      const bridge = host.kveria;
      if (bridge === undefined) {
        return;
      }

      const quickstartManifest = {
        schemaVersion: 1,
        id: "quickstart",
        name: "Quickstart Vault",
        createdAt: "2026-12-15T12:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/mock-vault/notes",
            access: "read-write",
            includeGlobs: ["**/*"],
            excludeGlobs: [],
          },
        ],
      };

      const files = new Map<string, string>([
        ["/mock-vault/notes/quickstart-note.md", "# Quickstart\n\nReady.\n"],
        [
          "/mock-vault/notes/architecture.excalidraw",
          JSON.stringify({ type: "excalidraw", version: 2, elements: [] }),
        ],
        ["/mock-vault/notes/brainstorm.xmind", "Root Idea\n  Child Concept\n"],
        [
          "/mock-vault/notes/graph.json",
          JSON.stringify({ nodes: [{ id: "a", label: "Alpha" }], links: [] }),
        ],
      ]);
      files.set(
        "/mock-vault/notes/plugin-board.kvcanvas",
        JSON.stringify({
          format: "kveria.canvas",
          schemaVersion: 2,
          id: "plugin-board",
          title: "Plugin Board",
          nodes: [
            {
              id: "board-1",
              type: "org.kveria.format-suite.board",
              typeVersion: 1,
              position: { x: 80, y: 80 },
              size: { width: 300, height: 200 },
              data: { title: "Plugin Board", note: "**Initial**" },
            },
            {
              id: "sandbox-1",
              type: "org.kveria.format-suite.sandbox",
              typeVersion: 1,
              position: { x: 460, y: 80 },
              size: { width: 300, height: 240 },
              data: {},
            },
          ],
          edges: [],
          layers: [
            {
              id: "layer-default",
              name: "Default",
              order: 0,
              visible: true,
              locked: false,
              opacity: 1,
              kind: "default",
            },
          ],
          resources: [],
          strokes: [],
          extensions: {
            "kveria.actorWorld": {
              schemaVersion: 1,
              tickRate: 30,
              variables: { light: false },
            },
          },
        }),
      );

      let suiteEnabled = false;
      let failNextXmindRender = true;
      let projectionCount = 0;
      let currentSourceSha = "c".repeat(64);
      const hashHex = async (text: string): Promise<string> => {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(text),
        );
        return [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");
      };

      const buildPluginItem = () => ({
        pluginId: "org.kveria.format-suite",
        name: "Format & Local LLM Suite",
        version: "0.1.0",
        runtime: "js-utility",
        license: "Apache-2.0",
        bundleSha256: "a".repeat(64),
        manifestSha256: "b".repeat(64),
        trustLevel: "verified-local",
        enabled: suiteEnabled,
        status: suiteEnabled ? "active" : "disabled",
        lifecycleState: suiteEnabled ? "active" : "disabled",
        runtimeHealth: suiteEnabled ? "ready" : "unregistered",
        requestedCapabilities: ["ui:panel", "vault:read", "llm:complete"],
        grantedCapabilities: suiteEnabled
          ? ["ui:panel", "vault:read", "llm:complete"]
          : [],
        consentSummary: [],
        updatedAt: "2026-12-15T12:00:00.000Z",
      });

      bridge.completeOnboarding = (input: {
        readonly locale: "en" | "zh-CN";
        readonly theme: "system" | "light" | "dark";
        readonly createQuickstart: boolean;
      }) =>
        Promise.resolve({
          paths: { profilesDir: "/mock-config/profiles" },
          profile: {
            schemaVersion: 1,
            id: "default",
            locale: input.locale,
            theme: input.theme,
            vimPreviewEnabled: false,
            recentVaultIds: input.createQuickstart ? ["quickstart"] : [],
            providers: [],
            keymapOverrides: {},
          },
          quickstartVault: input.createQuickstart ? quickstartManifest : null,
        });

      bridge.createQuickstartVault = () =>
        Promise.resolve({
          manifest: quickstartManifest,
          manifestPath: "/mock-vault/quickstart.vault.jsonc",
        });

      bridge.openVault = () =>
        Promise.resolve({
          manifest: quickstartManifest,
          manifestPath: "/mock-vault/quickstart.vault.jsonc",
        });

      bridge.scanVaultTree = () =>
        Promise.resolve({
          vaultId: "quickstart",
          nodes: [
            {
              id: "source:notes",
              parentId: null,
              name: "Notes",
              path: "/mock-vault/notes",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              expanded: true,
              children: [...files.keys()].sort().map((filePath) => {
                const name = filePath.split("/").pop() ?? "file";
                return {
                  id: `node:notes:${name}`,
                  parentId: "source:notes",
                  name,
                  path: filePath,
                  kind: name.endsWith(".kvcanvas")
                    ? "canvas"
                    : name.endsWith(".json")
                      ? "file"
                      : "note",
                  status: "synced",
                  sourceRefId: "notes",
                  access: "read-write",
                };
              }),
            },
          ],
        });

      bridge.readNote = (req: { readonly filePath: string }) => {
        const content = files.get(req.filePath) ?? "";
        return Promise.resolve({
          vaultId: "quickstart",
          filePath: req.filePath,
          content,
          byteSize: content.length,
          mtimeMs: 1000,
          sha256: currentSourceSha,
        });
      };

      bridge.readCanvas = (req: { readonly filePath: string }) => {
        const content = files.get(req.filePath);
        if (content === undefined) {
          return Promise.reject(
            Object.assign(new Error("Canvas missing"), {
              code: "FILE_NOT_FOUND",
            }),
          );
        }
        return hashHex(content).then((sha) => ({
          vaultId: "quickstart",
          filePath: req.filePath,
          content,
          byteSize: content.length,
          mtimeMs: 1000,
          sha256: sha,
          readOnly: false,
          sourceRefId: "notes",
        }));
      };

      bridge.saveCanvas = async (req: {
        readonly filePath: string;
        readonly content: string;
      }) => {
        files.set(req.filePath, req.content);
        return {
          ok: true,
          conflict: false,
          vaultId: "quickstart",
          filePath: req.filePath,
          byteSize: req.content.length,
          sha256: await hashHex(req.content),
          reconciled: true,
        };
      };

      bridge.createCanvas = (req: {
        readonly fileName: string;
        readonly parentDir?: string;
        readonly content?: string;
        readonly sourceRefId?: string;
        readonly autoRenameOnCollision?: boolean;
      }) => {
        const dir = req.parentDir ?? "/mock-vault/notes";
        const baseName = req.fileName.toLowerCase().endsWith(".kvcanvas")
          ? req.fileName
          : `${req.fileName}.kvcanvas`;
        let finalName = baseName;
        let seq = 1;
        while (files.has(`${dir}/${finalName}`)) {
          finalName = baseName.replace(/\.kvcanvas$/, ` ${seq}.kvcanvas`);
          seq += 1;
        }
        const filePath = `${dir}/${finalName}`;
        const content =
          req.content ??
          JSON.stringify({
            format: "kveria.canvas",
            schemaVersion: 2,
            id: "created",
          });
        files.set(filePath, content);
        return Promise.resolve({
          vaultId: "quickstart",
          filePath,
          sourceRefId: req.sourceRefId ?? "notes",
          relativePath: finalName,
        });
      };

      bridge.projectPluginCanvas = (req: {
        readonly pluginId: string;
        readonly viewerId: string;
        readonly filePath: string;
        readonly sourceRefId?: string;
        readonly params?: Record<string, unknown>;
        readonly mode?: "linked" | "snapshot";
      }) => {
        projectionCount += 1;
        const relativePath =
          String(req.filePath).split("/").pop() ?? "graph.json";
        const params = req.params ?? {};
        const binding = {
          pluginId: req.pluginId,
          viewerId: req.viewerId,
          sourceRefId: req.sourceRefId ?? "notes",
          relativePath,
          sourceSha256: currentSourceSha,
          params,
          pluginVersion: "0.1.0",
          label: "Node Graph Projection",
        };
        const document = {
          format: "kveria.canvas",
          schemaVersion: 2,
          id: "projected-node-graph",
          title: "Projected Node Graph",
          nodes: [
            {
              id: "n1",
              type: "note",
              typeVersion: 1,
              position: { x: 40, y: 40 },
              size: { width: 220, height: 100 },
              data: {
                title: `Projected ${projectionCount}`,
                text: `Horizon ${String(params.horizon ?? "default")}`,
              },
            },
            {
              id: "proj-board-1",
              type: "org.kveria.format-suite.board",
              typeVersion: 1,
              position: { x: 300, y: 40 },
              size: { width: 280, height: 180 },
              data: { title: "Projected Plugin Board", note: "Read only" },
            },
          ],
          edges: [],
          layers: [
            {
              id: "layer-background",
              name: "Background",
              order: 0,
              visible: true,
              locked: false,
              opacity: 1,
              kind: "background",
            },
            {
              id: "layer-default",
              name: "Default",
              order: 1,
              visible: true,
              locked: false,
              opacity: 1,
              kind: "default",
            },
            {
              id: "layer-foreground",
              name: "Foreground Ink",
              order: 2,
              visible: true,
              locked: false,
              opacity: 1,
              kind: "foreground",
            },
          ],
          resources: [],
          strokes: [],
          extensions: {
            "kveria.linkedView": {
              schemaVersion: 1,
              mode: req.mode === "snapshot" ? "snapshot" : "linked",
              binding,
            },
          },
        };
        return Promise.resolve({
          pluginId: req.pluginId,
          viewerId: req.viewerId,
          binding,
          document,
          warnings: ["Projected visible node graph"],
        });
      };

      bridge.readPluginCanvasNodeRenderer = (req: {
        readonly pluginId: string;
        readonly nodeType: string;
        readonly typeVersion: number;
      }) => {
        if (
          !suiteEnabled ||
          req.pluginId !== "org.kveria.format-suite" ||
          req.nodeType !== "org.kveria.format-suite.sandbox" ||
          req.typeVersion !== 1
        ) {
          return Promise.reject(
            Object.assign(new Error("Sandbox renderer unavailable"), {
              code: "PLUGIN_NOT_FOUND",
            }),
          );
        }
        return Promise.resolve({
          pluginId: req.pluginId,
          nodeType: req.nodeType,
          typeVersion: req.typeVersion,
          entry: "ui/renderer.html",
          sha256: "e".repeat(64),
          html: "<!doctype html><html><body>sandbox</body></html>",
          url: "/sandbox-renderer.html",
        });
      };

      (
        window as unknown as {
          __kveriaProjectionMock?: Record<string, unknown>;
        }
      ).__kveriaProjectionMock = {
        getFile: (path: string) => files.get(path) ?? null,
        setSourceSha: (sha: string) => {
          currentSourceSha = sha;
        },
        getProjectionCount: () => projectionCount,
      };

      bridge.listPlugins = () =>
        Promise.resolve({
          profileId: "default",
          vaultId: "quickstart",
          globalPluginsEnabled: true,
          airGapped: false,
          plugins: [buildPluginItem()],
        });

      bridge.enablePlugin = () => {
        suiteEnabled = true;
        return Promise.resolve({
          pluginId: "org.kveria.format-suite",
          status: "active",
          plugin: buildPluginItem(),
        });
      };

      bridge.disablePlugin = () => {
        suiteEnabled = false;
        return Promise.resolve({
          pluginId: "org.kveria.format-suite",
          status: "disabled",
          runtimeHealth: "unregistered",
          plugin: buildPluginItem(),
        });
      };

      bridge.getActivePluginContributions = () =>
        Promise.resolve({
          vaultId: "quickstart",
          catalog: suiteEnabled
            ? {
                llmProviders: [
                  {
                    pluginId: "org.kveria.format-suite",
                    pluginName: "Format & Local LLM Suite",
                    pluginVersion: "0.1.0",
                    runtime: "js-utility",
                    provider: {
                      id: "plugin-local-mlx",
                      label: "Plugin MLX Model",
                      kind: "local",
                      baseUrl: "http://127.0.0.1:11499/v1",
                      models: ["qwen3-plugin-4b"],
                    },
                    offlineMode: true,
                  },
                ],
                fileViewers: [
                  {
                    pluginId: "org.kveria.format-suite",
                    pluginName: "Format & Local LLM Suite",
                    pluginVersion: "0.1.0",
                    runtime: "js-utility",
                    viewer: {
                      id: "excalidraw-viewer",
                      label: "Excalidraw Canvas",
                      extensions: [".excalidraw"],
                      panelKind: "file-viewer",
                      readOnly: true,
                    },
                  },
                  {
                    pluginId: "org.kveria.format-suite",
                    pluginName: "Format & Local LLM Suite",
                    pluginVersion: "0.1.0",
                    runtime: "js-utility",
                    viewer: {
                      id: "xmind-viewer",
                      label: "XMind Outliner",
                      extensions: [".xmind"],
                      panelKind: "custom-panel",
                      readOnly: true,
                    },
                  },
                  {
                    pluginId: "org.kveria.format-suite",
                    pluginName: "Format & Local LLM Suite",
                    pluginVersion: "0.1.0",
                    runtime: "js-utility",
                    viewer: {
                      id: "node-graph",
                      label: "Node Graph Projection",
                      extensions: [".json"],
                      panelKind: "canvas-projection",
                      readOnly: true,
                      projection: {
                        method: "canvas.project",
                        timeoutMs: 2000,
                        maxPayloadBytes: 65536,
                      },
                    },
                  },
                ],
                ingestors: [],
                tools: [],
                canvasNodes: [
                  {
                    pluginId: "org.kveria.format-suite",
                    pluginName: "Format & Local LLM Suite",
                    pluginVersion: "0.1.0",
                    runtime: "js-utility",
                    grantedCapabilities: [
                      "ui:panel",
                      "vault:read",
                      "llm:complete",
                    ],
                    node: {
                      type: "org.kveria.format-suite.board",
                      typeVersion: 1,
                      label: "Plugin Board",
                      labelI18n: { "zh-CN": "插件看板" },
                      description: "Declarative plugin board node.",
                      category: "plugins",
                      icon: "board",
                      inputs: [{ id: "in", dataType: "any" }],
                      outputs: [{ id: "out", dataType: "any" }],
                      configSchema: {
                        fields: [
                          {
                            key: "title",
                            type: "text",
                            label: "Title",
                            labelI18n: { "zh-CN": "标题" },
                            required: true,
                            maxLength: 128,
                            defaultValue: "Plugin Board",
                          },
                          {
                            key: "note",
                            type: "textarea",
                            label: "Note",
                            maxLength: 2000,
                            defaultValue: "",
                          },
                        ],
                      },
                      defaultData: { title: "Plugin Board", note: "" },
                      renderer: { tier: "declarative", view: "form" },
                      exportCapabilities: [
                        { format: "markdown", kind: "semantic" },
                      ],
                      agentDescription: "Declarative plugin board node.",
                    },
                  },
                  {
                    pluginId: "org.kveria.format-suite",
                    pluginName: "Format & Local LLM Suite",
                    pluginVersion: "0.1.0",
                    runtime: "js-utility",
                    grantedCapabilities: [
                      "ui:panel",
                      "vault:read",
                      "llm:complete",
                    ],
                    node: {
                      type: "org.kveria.format-suite.sandbox",
                      typeVersion: 1,
                      label: "Plugin Sandbox",
                      description: "Sandboxed plugin Canvas node.",
                      category: "plugins",
                      icon: "sandbox",
                      inputs: [],
                      outputs: [],
                      configSchema: { fields: [] },
                      defaultData: {},
                      renderer: {
                        tier: "sandboxed",
                        entry: "ui/renderer.html",
                        sha256: "e".repeat(64),
                        capabilities: [
                          "node.read",
                          "node.write",
                          "vault.read",
                          "media.read",
                          "approval.request",
                          "export.request",
                          "action.dispatch",
                        ],
                        timeoutMs: 2000,
                        maxPayloadBytes: 2048,
                        maxMessagesPerSecond: 40,
                      },
                      exportCapabilities: [],
                      agentDescription: "Sandboxed plugin Canvas node.",
                    },
                  },
                ],
              }
            : {
                llmProviders: [],
                fileViewers: [],
                ingestors: [],
                tools: [],
                canvasNodes: [],
              },
          viewerHints: suiteEnabled
            ? []
            : [
                {
                  pluginId: "org.kveria.format-suite",
                  pluginName: "Format & Local LLM Suite",
                  viewerId: "excalidraw-viewer",
                  viewerLabel: "Excalidraw Canvas",
                  extensions: [".excalidraw"],
                  state: "disabled",
                  reason: "disabled",
                },
              ],
        });

      bridge.renderPluginFileViewer = (req: { readonly filePath: string }) => {
        if (req.filePath.endsWith(".excalidraw")) {
          return Promise.resolve({
            pluginId: "org.kveria.format-suite",
            viewerId: "excalidraw-viewer",
            panelKind: "file-viewer",
            payload: {
              kind: "svg-scene",
              title: "Architecture Diagram",
              width: 320,
              height: 180,
              svg: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="120" height="60"/></svg>',
              summary: "Excalidraw diagram rendered by plugin",
            },
          });
        }
        if (failNextXmindRender) {
          failNextXmindRender = false;
          return Promise.reject(
            Object.assign(new Error("Simulated XMind timeout"), {
              code: "INTERNAL_ERROR",
            }),
          );
        }
        return Promise.resolve({
          pluginId: "org.kveria.format-suite",
          viewerId: "xmind-viewer",
          panelKind: "custom-panel",
          payload: {
            kind: "structured-tree",
            title: "Brainstorm Map",
            summary: "XMind hierarchy preview",
            root: {
              id: "root",
              label: "Root Idea",
              children: [
                { id: "c1", label: "Child Concept", detail: "Node 1" },
              ],
            },
          },
        });
      };
    });

    await completeOnboardingToQuickstart(page);

    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(
      explorer.getByRole("button", { name: "architecture.excalidraw" }),
    ).toBeVisible();

    // 1. Disabled plugin viewer -> unsupported fallback card replaces editor + offers shortcut.
    await explorer
      .getByRole("button", { name: "architecture.excalidraw" })
      .click();
    const fallbackCard = page.getByTestId("kveria-unsupported-format-card");
    await expect(fallbackCard).toBeVisible();
    await expect(fallbackCard).toContainText(".excalidraw");
    await expect(
      fallbackCard.getByTestId("kveria-unsupported-plugin-hint"),
    ).toContainText("Format & Local LLM Suite");

    // 2. Shortcut opens Settings -> Plugins -> enable plugin -> .excalidraw renders SVG scene!
    await fallbackCard.getByTestId("kveria-open-plugin-manager-btn").click();
    const settingsDialog = page.getByTestId("kveria-settings-dialog");
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByTestId("kveria-settings-section-plugins"),
    ).toBeVisible();
    await settingsDialog
      .getByRole("switch", {
        name: /Toggle Plugin: Format & Local LLM Suite/,
      })
      .click();
    await expect(
      settingsDialog.getByTestId(
        "kveria-plugin-contributions-org.kveria.format-suite",
      ),
    ).toContainText("FileViewer");
    await settingsDialog.getByRole("button", { name: "Close" }).click();

    await expect(
      page.getByTestId("kveria-plugin-viewer-svg-scene"),
    ).toBeVisible();
    await expect(page.locator("script[data-injected]")).toHaveCount(0);

    // 2b. Plugin declarative Canvas node renders/edits in Canvas Panel via undoable commands.
    await explorer
      .getByRole("button", { name: "plugin-board.kvcanvas" })
      .click();
    await expect(page.getByTestId("kveria-canvas-node-board-1")).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-node-board-1"),
    ).toHaveAttribute("data-node-trust-tier", "declarative");
    const boardField = page.getByTestId(
      "kveria-canvas-node-field-board-1-title",
    );
    await expect(boardField).toHaveValue("Plugin Board");
    await page.waitForTimeout(500);
    await boardField.fill("Edited Plugin Board");
    await expect(boardField).toHaveValue("Edited Plugin Board", {
      timeout: 10_000,
    });
    await boardField.blur();
    await page.waitForTimeout(300);
    await page.getByTestId("kveria-canvas-save").click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (
            window as unknown as {
              __kveriaProjectionMock: {
                getFile: (path: string) => string | null;
              };
            }
          ).__kveriaProjectionMock.getFile(
            "/mock-vault/notes/plugin-board.kvcanvas",
          ),
        ),
      )
      .toContain("Edited Plugin Board");

    // 2c. Sandboxed plugin Canvas renderer mounts via host-resolved asset URL
    // under strict CSP, runs its script, and completes capability-gated RPC.
    const sandboxIframe = page.getByTestId(
      "kveria-canvas-sandbox-iframe-sandbox-1",
    );
    await expect(sandboxIframe).toBeVisible();
    expect(await sandboxIframe.getAttribute("sandbox")).toBe("allow-scripts");
    const sandboxOutput = page
      .frameLocator('[data-testid="kveria-canvas-sandbox-iframe-sandbox-1"]')
      .getByTestId("sandbox-output");
    await expect
      .poll(async () => (await sandboxOutput.textContent()) ?? "", {
        timeout: 15_000,
      })
      .not.toBe("booting");
    const sandboxTelemetry = JSON.parse(
      (await sandboxOutput.textContent()) ?? "{}",
    ) as Record<string, unknown>;
    expect(sandboxTelemetry.probes).toEqual({
      parentDocument: false,
      topLocation: false,
      kveria: "undefined",
      ipcRenderer: "undefined",
      require: "undefined",
      process: "undefined",
      electron: "undefined",
      localStorage: "blocked",
    });
    expect(sandboxTelemetry.nodeGet).toMatchObject({
      nodeId: "sandbox-1",
      type: "org.kveria.format-suite.sandbox",
      readOnly: false,
      hasData: true,
    });
    expect(sandboxTelemetry.update).toBe("ok");
    expect(sandboxTelemetry.vaultRead).toBe("allowed");
    expect(sandboxTelemetry.mediaResolve).toEqual({
      url: "kveria-media://quickstart/notes/media/photo.png",
    });
    expect(sandboxTelemetry.approval).toBe("METHOD_UNAVAILABLE");
    expect(sandboxTelemetry.export).toBe("METHOD_UNAVAILABLE");
    expect(sandboxTelemetry.actionDispatch).toMatchObject({
      ok: true,
      applied: true,
    });
    expect(sandboxTelemetry.payload).toBe("PAYLOAD_TOO_LARGE");
    expect(sandboxTelemetry.unknownMethod).toBe("UNKNOWN_METHOD");

    // 3. Open .xmind -> initial fault shows error + Retry button recovers cleanly.
    await explorer.getByRole("button", { name: "brainstorm.xmind" }).click();
    const viewerError = page.getByTestId("kveria-plugin-viewer-error");
    await expect(viewerError).toBeVisible();
    await viewerError.getByTestId("kveria-plugin-viewer-retry").click();
    const xmindTree = page.getByTestId("kveria-plugin-viewer-structured-tree");
    await expect(xmindTree).toBeVisible();
    await expect(xmindTree).toContainText("Child Concept");

    // 3b. Open graph.json -> generic canvas-projection renders CanvasPanel with
    // linked banner, explicit refresh, snapshot save, and tamper diagnostics.
    await explorer.getByRole("button", { name: "graph.json" }).click();
    const projection = page.getByTestId("kveria-plugin-canvas-projection");
    await expect(projection).toBeVisible();
    const canvasPanel = page.getByTestId("kveria-canvas-panel");
    await expect(canvasPanel).toBeVisible();
    await expect(
      canvasPanel.getByTestId("kveria-canvas-linked-view-banner"),
    ).toBeVisible();
    await expect(
      canvasPanel.getByTestId("kveria-canvas-linked-view-mode"),
    ).toHaveText("Linked");
    await expect(
      canvasPanel.getByTestId("kveria-canvas-linked-view-source"),
    ).toContainText("notes/graph.json");
    await expect(
      canvasPanel.getByTestId("kveria-canvas-linked-view-plugin"),
    ).toContainText("org.kveria.format-suite/node-graph");
    await expect(page.getByTestId("kveria-canvas-node-title-n1")).toHaveValue(
      "Projected 1",
    );
    await expect(
      page.getByTestId("kveria-canvas-node-proj-board-1"),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-node-field-proj-board-1-title"),
    ).toBeDisabled();
    await expect(
      page.getByTestId("kveria-canvas-node-field-proj-board-1-title"),
    ).toHaveValue("Projected Plugin Board");
    await expect(
      canvasPanel.getByTestId("kveria-canvas-linked-view-diagnostics"),
    ).toHaveCount(0);

    // Explicit refresh re-projects through the validated bridge.
    await canvasPanel.getByTestId("kveria-canvas-linked-view-refresh").click();
    await expect(page.getByTestId("kveria-canvas-node-title-n1")).toHaveValue(
      "Projected 2",
    );

    // Explicit snapshot save persists a self-contained .kvcanvas without overwriting source.
    await canvasPanel
      .getByTestId("kveria-canvas-linked-view-save-snapshot")
      .click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (
            window as unknown as {
              __kveriaProjectionMock: {
                getFile: (path: string) => string | null;
              };
            }
          ).__kveriaProjectionMock.getFile(
            "/mock-vault/notes/graph.snapshot.kvcanvas",
          ),
        ),
      )
      .toContain('"mode": "snapshot"');
    const snapshotContent = await page.evaluate(() =>
      (
        window as unknown as {
          __kveriaProjectionMock: {
            getFile: (path: string) => string | null;
          };
        }
      ).__kveriaProjectionMock.getFile(
        "/mock-vault/notes/graph.snapshot.kvcanvas",
      ),
    );
    expect(snapshotContent).toContain('"kveria.linkedView"');
    expect(snapshotContent).toContain("Projected 2");

    // Re-open source, tamper the source hash, then save a linked view that
    // surfaces explicit SOURCE_TAMPERED diagnostics and recovers on refresh.
    await explorer.getByRole("button", { name: "graph.json" }).click();
    await expect(page.getByTestId("kveria-canvas-node-title-n1")).toHaveValue(
      "Projected 3",
    );
    await page.evaluate(() => {
      (
        window as unknown as {
          __kveriaProjectionMock: {
            setSourceSha: (sha: string) => void;
          };
        }
      ).__kveriaProjectionMock.setSourceSha("d".repeat(64));
    });
    await page.getByTestId("kveria-canvas-linked-view-save-linked").click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (
            window as unknown as {
              __kveriaProjectionMock: {
                getFile: (path: string) => string | null;
              };
            }
          ).__kveriaProjectionMock.getFile(
            "/mock-vault/notes/graph.linked.kvcanvas",
          ),
        ),
      )
      .toContain('"mode": "linked"');
    const savedLinkedPanel = page.getByTestId("kveria-canvas-panel");
    await expect(
      savedLinkedPanel.getByTestId("kveria-canvas-linked-view-mode"),
    ).toHaveText("Linked");
    await expect(
      savedLinkedPanel.getByTestId("kveria-canvas-linked-view-diagnostics"),
    ).toBeVisible();
    await expect(
      savedLinkedPanel.locator('[data-diagnostic-code="SOURCE_TAMPERED"]'),
    ).toBeVisible();
    await savedLinkedPanel
      .getByTestId("kveria-canvas-linked-view-refresh")
      .click();
    await expect(page.getByTestId("kveria-canvas-node-title-n1")).toHaveValue(
      "Projected 4",
    );
    await expect(
      savedLinkedPanel.getByTestId("kveria-canvas-linked-view-diagnostics"),
    ).toHaveCount(0);
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (
            window as unknown as {
              __kveriaProjectionMock: {
                getFile: (path: string) => string | null;
              };
            }
          ).__kveriaProjectionMock.getFile(
            "/mock-vault/notes/graph.linked.kvcanvas",
          ),
        ),
      )
      .toContain("d".repeat(64));

    // 4. Open Agents tab -> plugin LlmProvider is visible and selectable with badge.
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Switch to Agent Multiplexer");
    await page.keyboard.press("Enter");
    const providerSelect = page.getByTestId("kveria-agent-provider-select");
    await expect(providerSelect).toBeVisible();
    const pluginOptionValue = await providerSelect
      .locator("option")
      .evaluateAll((opts) => {
        const found = opts.find((o) =>
          (o.textContent ?? "").includes("Plugin MLX Model"),
        );
        return found instanceof HTMLOptionElement ? found.value : null;
      });
    expect(pluginOptionValue).not.toBeNull();
    await providerSelect.selectOption(pluginOptionValue ?? "");
    await expect(
      page.getByTestId("kveria-agent-plugin-provider-badge"),
    ).toContainText("Format & Local LLM Suite");

    // 5. Hot disable removes plugin Canvas node definitions immediately -> unknown placeholder.
    await explorer
      .getByRole("button", { name: "plugin-board.kvcanvas" })
      .click();
    await expect(
      page.getByTestId("kveria-canvas-declarative-board-1"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const disableDialog = page.getByTestId("kveria-settings-dialog");
    await expect(disableDialog).toBeVisible();
    await expect(
      disableDialog.getByTestId("kveria-settings-section-plugins"),
    ).toBeVisible();
    await disableDialog
      .getByRole("switch", {
        name: /Toggle Plugin: Format & Local LLM Suite/,
      })
      .click();
    await disableDialog.getByRole("button", { name: "Close" }).click();
    const unknownPluginNode = page.getByTestId("kveria-canvas-node-board-1");
    await expect(unknownPluginNode).toBeVisible();
    await expect(unknownPluginNode).toContainText(
      "org.kveria.format-suite.board",
    );
    await expect(unknownPluginNode).toContainText(
      "Preserved unknown node type",
    );
    const unknownSandboxNode = page.getByTestId("kveria-canvas-node-sandbox-1");
    await expect(unknownSandboxNode).toBeVisible();
    await expect(unknownSandboxNode).toContainText(
      "org.kveria.format-suite.sandbox",
    );

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
  test("KVR-0071 Settings -> AI Providers adds/edits/removes bindings, stores only key refs, enforces Air-Gap, and drives Agent Chat selection", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);
    const secret = "dummy-credential-value-for-e2e";

    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-providers").click();
    const section = dialog.getByTestId("kveria-settings-section-providers");
    await expect(section).toBeVisible();
    await expect(
      section.getByRole("heading", { name: "AI Providers" }),
    ).toBeVisible();
    await expect(
      section.getByTestId("kveria-provider-empty-state"),
    ).toBeVisible();
    await expect(
      section.getByTestId("kveria-active-provider-select"),
    ).toBeDisabled();

    // Add a local Ollama-style provider with a stored keychain reference.
    await section.getByTestId("kveria-provider-add-button").click();
    const form = section.getByTestId("kveria-provider-form");
    await expect(form).toBeVisible();
    await expect(section.getByLabel("Provider Kind")).toBeVisible();
    await section.getByTestId("kveria-provider-id-input").fill("local-ollama");
    await section
      .getByTestId("kveria-provider-label-input")
      .fill("Local Ollama");
    await section
      .getByTestId("kveria-provider-endpoint-input")
      .fill("http://127.0.0.1:11434/v1");
    await section
      .getByTestId("kveria-provider-model-input")
      .fill("qwen2.5-coder");
    await section
      .getByTestId("kveria-provider-credential-ref-input")
      .fill("kveria.provider.default.local-ollama");
    await expect(
      section.getByTestId("kveria-provider-tier-badge"),
    ).toContainText("Local-only");
    await section.getByTestId("kveria-provider-secret-input").fill(secret);
    await section.getByTestId("kveria-provider-save-button").click();
    const localEntry = section.getByTestId(
      "kveria-provider-entry-local-ollama",
    );
    await expect(localEntry).toBeVisible();
    await expect(localEntry).toContainText("Local Ollama");
    await expect(localEntry).toContainText("Local-only");
    await expect(localEntry).toContainText("qwen2.5-coder");
    await expect(
      section.getByTestId("kveria-provider-active-badge-local-ollama"),
    ).toBeVisible();
    await expect(
      section.getByTestId("kveria-provider-credential-status-local-ollama"),
    ).toContainText("Key stored in OS keychain");
    await expect(section.getByTestId("kveria-provider-form")).toHaveCount(0);
    await expect(
      section.getByTestId("kveria-provider-secret-input"),
    ).toHaveCount(0);

    // Edit the provider's label and model.
    await section.getByTestId("kveria-provider-edit-local-ollama").click();
    await section
      .getByTestId("kveria-provider-label-input")
      .fill("Local Ollama Fast");
    await section.getByTestId("kveria-provider-model-input").fill("qwen3:8b");
    await section.getByTestId("kveria-provider-save-button").click();
    await expect(localEntry).toContainText("Local Ollama Fast");
    await expect(localEntry).toContainText("qwen3:8b");

    // Add a cloud provider; adding makes it active.
    await section.getByTestId("kveria-provider-add-button").click();
    await section.getByTestId("kveria-provider-id-input").fill("cloud-openai");
    await section
      .getByTestId("kveria-provider-label-input")
      .fill("Cloud OpenAI");
    await section
      .getByTestId("kveria-provider-endpoint-input")
      .fill("https://api.example.com/v1");
    await section.getByTestId("kveria-provider-model-input").fill("gpt-4.1");
    await expect(
      section.getByTestId("kveria-provider-tier-badge"),
    ).toContainText("Cloud");
    await section.getByTestId("kveria-provider-save-button").click();
    const cloudEntry = section.getByTestId(
      "kveria-provider-entry-cloud-openai",
    );
    await expect(cloudEntry).toBeVisible();
    await expect(
      section.getByTestId("kveria-provider-active-badge-cloud-openai"),
    ).toBeVisible();

    // Switch active provider back to local.
    await section.getByTestId("kveria-provider-activate-local-ollama").click();
    await expect(
      section.getByTestId("kveria-provider-active-badge-local-ollama"),
    ).toBeVisible();
    await expect(
      section.getByTestId("kveria-provider-active-badge-cloud-openai"),
    ).toHaveCount(0);

    // Agent Chat provider selector reflects the active profile provider.
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).not.toBeVisible();
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await palette.getByRole("searchbox").fill("Switch to Agent Multiplexer");
    await page.keyboard.press("Enter");
    const agentProviderSelect = page.getByTestId(
      "kveria-agent-provider-select",
    );
    await expect(agentProviderSelect).toHaveValue("local-ollama");

    // Enable Air-Gap and verify cloud provider blocking inline.
    await page.getByTestId("kveria-ribbon-settings").click();
    const dialogAgain = page.getByTestId("kveria-settings-dialog");
    await dialogAgain.getByTestId("kveria-settings-nav-privacy").click();
    await dialogAgain
      .getByRole("switch", { name: "Air-Gapped / Intranet-Only Mode" })
      .click();
    await expect(dialogAgain.getByTestId("kveria-airgap-notice")).toBeVisible();
    await dialogAgain.getByTestId("kveria-settings-nav-providers").click();
    const sectionAgain = dialogAgain.getByTestId(
      "kveria-settings-section-providers",
    );
    await expect(
      sectionAgain.getByTestId("kveria-providers-airgap-notice"),
    ).toBeVisible();
    await expect(
      sectionAgain.getByTestId("kveria-provider-airgap-block-cloud-openai"),
    ).toContainText("Cloud providers are blocked");

    // Attempting to activate cloud under Air-Gap fails with an inline error.
    await sectionAgain
      .getByTestId("kveria-provider-activate-cloud-openai")
      .click();
    await expect(
      sectionAgain.getByTestId("kveria-provider-error"),
    ).toContainText("Air-Gapped");
    await expect(
      sectionAgain.getByTestId("kveria-provider-active-badge-local-ollama"),
    ).toBeVisible();

    // Adding a cloud provider under Air-Gap fails inline and keeps the form open.
    await sectionAgain.getByTestId("kveria-provider-add-button").click();
    await sectionAgain
      .getByTestId("kveria-provider-id-input")
      .fill("cloud-blocked");
    await sectionAgain
      .getByTestId("kveria-provider-endpoint-input")
      .fill("https://api.example.com/v1");
    await sectionAgain
      .getByTestId("kveria-provider-model-input")
      .fill("gpt-4.1");
    await sectionAgain.getByTestId("kveria-provider-save-button").click();
    await expect(
      sectionAgain.getByTestId("kveria-provider-error-airgap"),
    ).toContainText("Cloud providers are blocked");
    await expect(
      sectionAgain.getByTestId("kveria-provider-form"),
    ).toBeVisible();
    await sectionAgain.getByTestId("kveria-provider-cancel-button").click();

    // Delete stored credential reference and remove both providers.
    await sectionAgain
      .getByTestId("kveria-provider-delete-credential-local-ollama")
      .click();
    await expect(
      sectionAgain.getByTestId(
        "kveria-provider-credential-status-local-ollama",
      ),
    ).toContainText("Key not stored in OS keychain");
    await sectionAgain
      .getByTestId("kveria-provider-remove-cloud-openai")
      .click();
    await expect(
      sectionAgain.getByTestId("kveria-provider-entry-cloud-openai"),
    ).toHaveCount(0);
    await sectionAgain
      .getByTestId("kveria-provider-remove-local-ollama")
      .click();
    await expect(
      sectionAgain.getByTestId("kveria-provider-empty-state"),
    ).toBeVisible();

    const mockLog = await readMockLog(page);
    expect(mockLog.credentialRequests).toHaveLength(1);
    expect(mockLog.credentialRequests[0]).toMatchObject({
      keyRef: "kveria.provider.default.local-ollama",
      secretLength: secret.length,
      providerId: "local-ollama",
    });
    expect(mockLog.credentialDeletes).toEqual([
      "kveria.provider.default.local-ollama",
    ]);
    const profileUpdatesJson = JSON.stringify(mockLog.profileUpdates);
    expect(profileUpdatesJson).not.toContain(secret);
    expect(profileUpdatesJson).not.toContain('"secret"');
    expect(profileUpdatesJson).not.toContain('"apiKey"');
    expect(JSON.stringify(mockLog)).not.toContain(secret);
    expect(mockLog.profileUpdates.length).toBeGreaterThanOrEqual(4);
    const lastUpdate = mockLog.profileUpdates[
      mockLog.profileUpdates.length - 1
    ] as {
      readonly providers?: readonly unknown[];
      readonly activeProviderId?: string | null;
    };
    expect(lastUpdate.providers).toEqual([]);
    expect(lastUpdate.activeProviderId).toBeNull();

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0074 selects built-in LLM provider and ACP agent presets with safe prefill and zero console/CSP errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);
    const secret = "dummy-preset-credential-value-for-e2e";

    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-providers").click();
    const section = dialog.getByTestId("kveria-settings-section-providers");
    await expect(section).toBeVisible();

    // Add Provider exposes the localized preset picker and prefills editable fields.
    await section.getByTestId("kveria-provider-add-button").click();
    const presetSelect = section.getByLabel("Provider Preset");
    await expect(presetSelect).toBeVisible();
    await expect(presetSelect).toHaveValue("");
    await presetSelect.selectOption("openrouter");
    await expect(section.getByTestId("kveria-provider-id-input")).toHaveValue(
      "openrouter",
    );
    await expect(
      section.getByTestId("kveria-provider-label-input"),
    ).toHaveValue("OpenRouter");
    await expect(
      section.getByTestId("kveria-provider-endpoint-input"),
    ).toHaveValue("https://openrouter.ai/api/v1");
    await expect(
      section.getByTestId("kveria-provider-model-input"),
    ).toHaveValue("openai/gpt-4o-mini");
    await expect(
      section.getByTestId("kveria-provider-credential-ref-input"),
    ).toHaveValue("kveria.provider.openrouter");
    await expect(
      section.getByTestId("kveria-provider-tier-badge"),
    ).toContainText("Cloud");
    await expect(
      section.getByTestId("kveria-provider-preset-hint"),
    ).toContainText("provider/model");
    await expect(
      section.getByTestId("kveria-provider-secret-input"),
    ).toHaveValue("");

    // Enterprise presets show replacement hints; local presets omit credential key refs.
    await presetSelect.selectOption("aws-bedrock");
    await expect(section.getByTestId("kveria-provider-id-input")).toHaveValue(
      "aws-bedrock",
    );
    await expect(
      section.getByTestId("kveria-provider-endpoint-input"),
    ).toHaveValue("https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1");
    await expect(
      section.getByTestId("kveria-provider-preset-hint"),
    ).toContainText("us-east-1");
    await presetSelect.selectOption("local-ollama");
    await expect(section.getByTestId("kveria-provider-id-input")).toHaveValue(
      "local-ollama",
    );
    await expect(
      section.getByTestId("kveria-provider-credential-ref-input"),
    ).toHaveValue("");
    await expect(
      section.getByTestId("kveria-provider-preset-hint"),
    ).toContainText("No credential key is required");

    // Save an OpenRouter preset with a credential stored by reference only.
    await presetSelect.selectOption("openrouter");
    await section.getByTestId("kveria-provider-secret-input").fill(secret);
    await section.getByTestId("kveria-provider-save-button").click();
    const entry = section.getByTestId("kveria-provider-entry-openrouter");
    await expect(entry).toBeVisible();
    await expect(entry).toContainText("OpenRouter");
    await expect(entry).toContainText("openai/gpt-4o-mini");
    await expect(
      section.getByTestId("kveria-provider-credential-status-openrouter"),
    ).toContainText("Key stored in OS keychain");
    await expect(
      section.getByTestId("kveria-provider-active-badge-openrouter"),
    ).toBeVisible();

    // Selecting the same preset again generates a non-colliding provider ID.
    await section.getByTestId("kveria-provider-add-button").click();
    await section
      .getByTestId("kveria-provider-preset-select")
      .selectOption("openrouter");
    await expect(section.getByTestId("kveria-provider-id-input")).toHaveValue(
      "openrouter-2",
    );
    await expect(
      section.getByTestId("kveria-provider-label-input"),
    ).toHaveValue("OpenRouter");
    await section.getByTestId("kveria-provider-cancel-button").click();

    // New built-in ACP presets appear in Agent Chat and switch runtime when selected.
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Switch to Agent Multiplexer");
    await page.keyboard.press("Enter");
    const providerSelect = page.getByTestId("kveria-agent-provider-select");
    await expect(providerSelect).toBeVisible();
    const acpOptions = await providerSelect
      .locator("option")
      .evaluateAll((options) =>
        options.map((option) =>
          option instanceof HTMLOptionElement ? option.value : "",
        ),
      );
    expect(acpOptions).toContain("external-acp-github-copilot-cli");
    expect(acpOptions).toContain("external-acp-factory-droid");
    expect(acpOptions).toContain("external-acp-grok-build");
    await providerSelect.selectOption("external-acp-github-copilot-cli");
    await expect(providerSelect).toHaveValue("external-acp-github-copilot-cli");
    await expect(page.getByTestId("kveria-agent-runtime-select")).toHaveValue(
      "external-acp",
    );
    await expect(page.getByTestId("kveria-agent-billing-badge")).toContainText(
      "External Subscription / ACP Managed",
    );

    const mockLog = await readMockLog(page);
    expect(mockLog.credentialRequests).toHaveLength(1);
    expect(mockLog.credentialRequests[0]).toMatchObject({
      keyRef: "kveria.provider.openrouter",
      secretLength: secret.length,
      providerId: "openrouter",
      label: "OpenRouter",
    });
    const profileUpdatesJson = JSON.stringify(mockLog.profileUpdates);
    expect(profileUpdatesJson).toContain('"id":"openrouter"');
    expect(profileUpdatesJson).toContain(
      '"endpointUrl":"https://openrouter.ai/api/v1"',
    );
    expect(profileUpdatesJson).not.toContain(secret);
    expect(profileUpdatesJson).not.toContain('"secret"');
    expect(JSON.stringify(mockLog)).not.toContain(secret);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0073 restores the persisted active profile provider into the default Agent Chat session after restart and sends runs with it", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await page.addInitScript(() => {
      const host = window as unknown as {
        kveria?: Record<string, unknown>;
        __kveriaProviderRunRequests?: RecordedProviderRunRequest[];
      };
      const bridge = host.kveria;
      if (bridge === undefined) {
        return;
      }
      const runRequests: RecordedProviderRunRequest[] = [];
      host.__kveriaProviderRunRequests = runRequests;
      const manifest = {
        schemaVersion: 1,
        id: "quickstart-vault",
        name: "Quickstart Vault",
        createdAt: "2026-12-16T00:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "$KVERIA_VAULT_PATH/quickstart",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      };
      bridge.getProfile = () =>
        Promise.resolve({
          isFirstLaunch: false,
          paths: { profilesDir: "/config/profiles" },
          profile: {
            schemaVersion: 1,
            id: "default",
            locale: "en",
            theme: "light",
            vimPreviewEnabled: false,
            recentVaultIds: ["quickstart-vault"],
            providers: [
              {
                id: "local-llama",
                kind: "builtin",
                label: "Local llama.cpp",
                modelId: "Qwen3-8B-Q4_K_M",
                endpointUrl: "http://127.0.0.1:18080/v1",
                credentialKeyRef: "kveria.provider.default.local-llama",
              },
            ],
            activeProviderId: "local-llama",
            keymapOverrides: {},
          },
          activeVault: {
            manifest,
            manifestPath: "/vault/quickstart/quickstart.vault.jsonc",
          },
        });
      bridge.listAgentSessions = () =>
        Promise.resolve({ vaultId: "quickstart-vault", sessions: [] });
      bridge.startAgentRun = (request: {
        readonly sessionId?: string;
        readonly provider?: {
          readonly id?: string;
          readonly model?: string;
          readonly kind?: string;
          readonly baseUrl?: string;
        };
      }) => {
        runRequests.push({
          ...(request.provider?.id !== undefined
            ? { providerId: request.provider.id }
            : {}),
          ...(request.provider?.model !== undefined
            ? { model: request.provider.model }
            : {}),
          ...(request.provider?.kind !== undefined
            ? { kind: request.provider.kind }
            : {}),
          ...(request.provider?.baseUrl !== undefined
            ? { baseUrl: request.provider.baseUrl }
            : {}),
          ...(request.sessionId !== undefined
            ? { sessionId: request.sessionId }
            : {}),
        });
        return Promise.resolve({
          runId: "run-provider-restart-1",
          sessionId: request.sessionId ?? "sess-main",
          vaultId: "quickstart-vault",
          status: "running",
          startedAt: "2026-12-16T00:00:00.000Z",
        });
      };
    });

    await page.goto("/");
    await expect(
      page.getByRole("dialog", { name: "Kveria First-Launch Setup" }),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Quickstart Vault");

    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Switch to Agent Multiplexer");
    await page.keyboard.press("Enter");
    const providerSelect = page.getByTestId("kveria-agent-provider-select");
    await expect(providerSelect).toBeVisible();
    await expect(providerSelect).toHaveValue("local-llama");
    await expect(page.getByTestId("kveria-agent-runtime-select")).toHaveValue(
      "built-in",
    );
    const billingBadge = page.getByTestId("kveria-agent-billing-badge");
    await expect(billingBadge).toHaveAttribute(
      "data-billing-kind",
      "builtin-free",
    );
    await expect(billingBadge).toContainText("$0.00 (Local / Intranet)");
    const selectedOptionText = await providerSelect
      .locator("option:checked")
      .textContent();
    expect(selectedOptionText ?? "").toContain("Qwen3-8B-Q4_K_M");

    await page
      .getByTestId("kveria-agent-composer-input")
      .fill("Hello from restored local llama provider");
    await page.getByTestId("kveria-agent-send-button").click();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                readonly __kveriaProviderRunRequests?: readonly RecordedProviderRunRequest[];
              }
            ).__kveriaProviderRunRequests?.length ?? 0,
        ),
      )
      .toBeGreaterThanOrEqual(1);
    const runRequests = await page.evaluate(
      () =>
        (
          window as unknown as {
            readonly __kveriaProviderRunRequests?: readonly RecordedProviderRunRequest[];
          }
        ).__kveriaProviderRunRequests ?? [],
    );
    expect(runRequests[0]).toEqual({
      providerId: "local-llama",
      model: "Qwen3-8B-Q4_K_M",
      kind: "local",
      baseUrl: "http://127.0.0.1:18080/v1",
      sessionId: "sess-main",
    });
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0085 clears provider API secret and form state when closing Settings or leaving AI Providers", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);
    const abandonedSecret = "dummy-abandoned-provider-secret";
    const abandonedEditSecret = "dummy-abandoned-edit-secret";

    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-providers").click();
    const section = dialog.getByTestId("kveria-settings-section-providers");
    await expect(section).toBeVisible();

    // Start an Add Provider form, enter a secret, then close Settings without saving.
    await section.getByTestId("kveria-provider-add-button").click();
    await expect(section.getByTestId("kveria-provider-form")).toBeVisible();
    await section.getByTestId("kveria-provider-id-input").fill("abandoned");
    await section
      .getByTestId("kveria-provider-secret-input")
      .fill(abandonedSecret);
    await expect(
      section.getByTestId("kveria-provider-secret-input"),
    ).toHaveValue(abandonedSecret);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).not.toBeVisible();

    // Reopen Settings: the abandoned form is closed and no secret remains in the DOM.
    await page.getByTestId("kveria-ribbon-settings").click();
    const reopenedDialog = page.getByTestId("kveria-settings-dialog");
    await expect(reopenedDialog).toBeVisible();
    await reopenedDialog.getByTestId("kveria-settings-nav-providers").click();
    const reopenedSection = reopenedDialog.getByTestId(
      "kveria-settings-section-providers",
    );
    await expect(reopenedSection).toBeVisible();
    await expect(
      reopenedSection.getByTestId("kveria-provider-form"),
    ).toHaveCount(0);
    await expect(
      reopenedSection.getByTestId("kveria-provider-secret-input"),
    ).toHaveCount(0);
    expect(await page.locator("body").innerHTML()).not.toContain(
      abandonedSecret,
    );

    // Opening Add Provider after the abandoned form yields empty form fields and secret.
    await reopenedSection.getByTestId("kveria-provider-add-button").click();
    await expect(
      reopenedSection.getByTestId("kveria-provider-id-input"),
    ).toHaveValue("");
    await expect(
      reopenedSection.getByTestId("kveria-provider-secret-input"),
    ).toHaveValue("");

    // Leaving the AI Providers section after entering a secret also clears the form.
    await reopenedSection
      .getByTestId("kveria-provider-id-input")
      .fill("abandoned-edit");
    await reopenedSection
      .getByTestId("kveria-provider-secret-input")
      .fill(abandonedEditSecret);
    await reopenedDialog.getByTestId("kveria-settings-nav-editor").click();
    await expect(
      reopenedDialog.getByTestId("kveria-settings-section-editor"),
    ).toBeVisible();
    expect(await page.locator("body").innerHTML()).not.toContain(
      abandonedEditSecret,
    );
    await reopenedDialog.getByTestId("kveria-settings-nav-providers").click();
    const returnedSection = reopenedDialog.getByTestId(
      "kveria-settings-section-providers",
    );
    await expect(
      returnedSection.getByTestId("kveria-provider-form"),
    ).toHaveCount(0);
    await returnedSection.getByTestId("kveria-provider-add-button").click();
    await expect(
      returnedSection.getByTestId("kveria-provider-id-input"),
    ).toHaveValue("");
    await expect(
      returnedSection.getByTestId("kveria-provider-secret-input"),
    ).toHaveValue("");

    // Escape closes the dialog and clears a pending secret just like the Close button.
    await returnedSection
      .getByTestId("kveria-provider-secret-input")
      .fill(abandonedSecret);
    await page.keyboard.press("Escape");
    await expect(reopenedDialog).not.toBeVisible();
    expect(await page.locator("body").innerHTML()).not.toContain(
      abandonedSecret,
    );
    await page.getByTestId("kveria-ribbon-settings").click();
    const finalDialog = page.getByTestId("kveria-settings-dialog");
    await expect(finalDialog).toBeVisible();
    await finalDialog.getByTestId("kveria-settings-nav-providers").click();
    const finalSection = finalDialog.getByTestId(
      "kveria-settings-section-providers",
    );
    await expect(finalSection.getByTestId("kveria-provider-form")).toHaveCount(
      0,
    );
    await expect(
      finalSection.getByTestId("kveria-provider-secret-input"),
    ).toHaveCount(0);

    const mockLog = await readMockLog(page);
    expect(mockLog.credentialRequests).toEqual([]);
    expect(JSON.stringify(mockLog)).not.toContain(abandonedSecret);
    expect(JSON.stringify(mockLog)).not.toContain(abandonedEditSecret);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0082 intercepts external Markdown links in Reading Mode without navigating the renderer", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);
    await completeOnboardingToQuickstart(page);

    await page.locator(".kveria-editor-viewport .cm-content").click();
    await page.keyboard.insertText(
      "\n\n# Link Safety\n\n[External Docs](https://example.com/docs)\n",
    );
    await page.getByTestId("kveria-notes-reading-toggle").click();

    const readingView = page.getByTestId("kveria-streamdown-reading-view");
    await expect(readingView).toBeVisible();
    const externalLink = readingView
      .locator("a.cm-kv-link")
      .filter({ hasText: "External Docs" });
    await expect(externalLink).toHaveAttribute(
      "href",
      "https://example.com/docs",
    );

    const urlBeforeClick = page.url();
    await externalLink.click();
    await expect(readingView).toBeVisible();
    expect(page.url()).toBe(urlBeforeClick);

    const mockLog = await readMockLog(page);
    expect(mockLog.externalUrls).toEqual(["https://example.com/docs"]);
    await expect(page.getByTestId("kveria-reading-exit-button")).toBeVisible();
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0088: real OS drag/drop imports files, attaches folders, clears overlay, and shows localized EN/zh-CN status", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page);

    await page.addInitScript(() => {
      interface MockSource {
        readonly id: string;
        readonly label: string;
        readonly rootUri: string;
        readonly includeGlobs: readonly string[];
        readonly excludeGlobs: readonly string[];
        readonly access: string;
      }
      interface MockDropRequest {
        readonly vaultId?: string;
        readonly items: readonly {
          readonly path: string;
          readonly name?: string;
        }[];
        readonly folderAccess?: string;
      }
      interface MockImportFile {
        readonly kind: "file";
        readonly sourcePath: string;
        readonly originalName: string;
        readonly fileName: string;
        readonly filePath: string;
        readonly sourceRefId: string;
        readonly relativePath: string;
        readonly byteSize: number;
        readonly sha256: string;
        readonly collided: boolean;
        readonly hiddenByGlob: boolean;
      }
      interface MockAttachedFolder {
        readonly kind: "folder";
        readonly sourcePath: string;
        readonly source: MockSource;
      }
      interface MockImportError {
        readonly path: string;
        readonly name: string;
        readonly code: string;
        readonly message: string;
      }

      const host = window as unknown as {
        kveria?: Record<string, unknown>;
        __kveriaDropPaths?: Record<string, string>;
        __kveriaDropLog?: { imports: RecordedDropImportRequest[] };
      };
      const bridge = host.kveria;
      if (bridge === undefined) {
        return;
      }
      const dropPaths: Record<string, string> = {};
      const dropLog: { imports: MockDropRequest[] } = { imports: [] };
      host.__kveriaDropPaths = dropPaths;
      host.__kveriaDropLog = dropLog;

      const manifest: {
        schemaVersion: number;
        id: string;
        name: string;
        createdAt: string;
        relocationHint: string;
        sources: MockSource[];
      } = {
        schemaVersion: 1,
        id: "drop-vault",
        name: "Drop Vault",
        createdAt: "2026-12-17T10:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/mock-vault/notes",
            includeGlobs: ["**/*"],
            excludeGlobs: [],
            access: "read-write",
          },
        ],
      };
      const files = new Map<string, { content: string; sha256: string }>([
        [
          "/mock-vault/notes/welcome.md",
          {
            content: "# Welcome\n\nDrop files here.\n",
            sha256: "sha-welcome",
          },
        ],
      ]);
      const attachedSources: MockSource[] = [];
      const slugify = (value: string): string =>
        value
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "source";

      bridge.getProfile = () =>
        Promise.resolve({
          isFirstLaunch: false,
          paths: { profilesDir: "/config/profiles" },
          profile: {
            schemaVersion: 1,
            id: "default",
            locale: "en",
            theme: "light",
            vimPreviewEnabled: false,
            keymapOverrides: {},
            recentVaultIds: ["drop-vault"],
          },
          activeVault: {
            manifest,
            manifestPath: "/mock-vault/drop.vault.jsonc",
          },
        });

      bridge.getPathForFile = (file: File): string | null => {
        if (file.name in dropPaths) {
          return dropPaths[file.name] ?? null;
        }
        return `/mock-drop/${file.name}`;
      };

      bridge.importVaultDroppedItems = (request: MockDropRequest) => {
        dropLog.imports.push(request);
        const imported: MockImportFile[] = [];
        const attached: MockAttachedFolder[] = [];
        const errors: MockImportError[] = [];
        for (const item of request.items) {
          const cleanPath = item.path;
          const name =
            cleanPath.split("/").filter(Boolean).pop() ?? item.name ?? "item";
          if (cleanPath.includes("/folders/")) {
            const taken = new Set(manifest.sources.map((src) => src.id));
            const baseId = slugify(name);
            let sourceId = baseId;
            let suffix = 2;
            while (taken.has(sourceId)) {
              sourceId = `${baseId}-${suffix}`;
              suffix += 1;
            }
            const source: MockSource = {
              id: sourceId,
              label: name,
              rootUri: cleanPath,
              includeGlobs: ["**/*"],
              excludeGlobs: [],
              access: request.folderAccess ?? "read-write",
            };
            manifest.sources.push(source);
            attachedSources.push(source);
            attached.push({
              kind: "folder",
              sourcePath: cleanPath,
              source,
            });
            continue;
          }
          if (name === "too-big.bin") {
            errors.push({
              path: cleanPath,
              name,
              code: "FILE_TOO_LARGE",
              message: "Dropped file exceeds the import size limit.",
            });
            continue;
          }
          const existingNames = new Set(
            [...files.keys()].map((path) => path.split("/").pop() ?? path),
          );
          let fileName = name;
          let suffix = 1;
          let collided = false;
          while (existingNames.has(fileName)) {
            collided = true;
            const dotIdx = name.lastIndexOf(".");
            const stem = dotIdx > 0 ? name.slice(0, dotIdx) : name;
            const ext = dotIdx > 0 ? name.slice(dotIdx) : "";
            fileName = `${stem} ${suffix}${ext}`;
            suffix += 1;
          }
          const filePath = `/mock-vault/notes/${fileName}`;
          const content = fileName.endsWith(".md")
            ? `# ${fileName}\n\nImported from OS drop.\n`
            : "binary";
          files.set(filePath, { content, sha256: `sha-${fileName}` });
          imported.push({
            kind: "file",
            sourcePath: cleanPath,
            originalName: name,
            fileName,
            filePath,
            sourceRefId: "notes",
            relativePath: `notes/${fileName}`,
            byteSize: content.length,
            sha256: `sha-${fileName}`,
            collided,
            hiddenByGlob: false,
          });
        }
        return Promise.resolve({
          vaultId: "drop-vault",
          manifest,
          manifestPath: "/mock-vault/drop.vault.jsonc",
          imported,
          attached,
          errors,
        });
      };

      bridge.scanVaultTree = () => {
        const noteChildren = [...files.keys()].sort().map((filePath) => {
          const name = filePath.split("/").pop() ?? "note.md";
          return {
            id: `node:notes:${name}`,
            parentId: "source:notes",
            name,
            path: filePath,
            kind: name.endsWith(".md") ? "note" : "media",
            status: "synced",
            sourceRefId: "notes",
            access: "read-write",
          };
        });
        return Promise.resolve({
          vaultId: "drop-vault",
          nodes: [
            {
              id: "source:notes",
              parentId: null,
              name: "Notes",
              path: "/mock-vault/notes",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              expanded: true,
              children: noteChildren,
            },
            ...attachedSources.map((source) => ({
              id: `source:${source.id}`,
              parentId: null,
              name: source.label,
              path: source.rootUri,
              kind: "folder",
              status: "synced",
              sourceRefId: source.id,
              access: source.access,
              expanded: true,
              children: [],
            })),
          ],
        });
      };

      bridge.readNote = (request: { readonly filePath: string }) => {
        const entry = files.get(request.filePath);
        if (entry === undefined) {
          return Promise.reject(
            Object.assign(new Error(`Note not found: ${request.filePath}`), {
              code: "FILE_NOT_FOUND",
            }),
          );
        }
        return Promise.resolve({
          vaultId: "drop-vault",
          filePath: request.filePath,
          content: entry.content,
          byteSize: entry.content.length,
          mtimeMs: 1700000000000,
          sha256: entry.sha256,
        });
      };
    });

    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Drop Vault");
    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(
      explorer.getByRole("button", { name: "welcome.md" }),
    ).toBeVisible();

    // Internal Explorer drag MIME never opens the external drop overlay.
    await page.evaluate(() => {
      const shell = document.querySelector(
        '[data-testid="kveria-workbench-shell"]',
      );
      if (shell === null) {
        throw new Error("Missing workbench shell");
      }
      const dt = new DataTransfer();
      dt.setData(
        "application/x-kveria-explorer-item",
        JSON.stringify({
          path: "/mock-vault/notes/welcome.md",
          name: "welcome.md",
          isDirectory: false,
          sourceRefId: "notes",
        }),
      );
      shell.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(page.getByTestId("kveria-drop-overlay")).toHaveCount(0);

    // Real external drag over the workbench + Explorer shows localized overlay and explorer dropzone
    // without flickering when moving across nested children.
    await page.evaluate(() => {
      const shell = document.querySelector(
        '[data-testid="kveria-workbench-shell"]',
      );
      const explorerEl = document.querySelector(
        '[data-testid="kveria-vault-explorer"]',
      );
      if (shell === null || explorerEl === null) {
        throw new Error("Missing workbench shell or explorer");
      }
      const dt = new DataTransfer();
      dt.items.add(
        new File(
          ["# Imported Note\n\nBody from OS drag.\n"],
          "imported-note.md",
          {
            type: "text/markdown",
          },
        ),
      );
      shell.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      explorerEl.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      explorerEl.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    const overlayEn = page.getByTestId("kveria-drop-overlay");
    await expect(overlayEn).toBeVisible();
    await expect(overlayEn).toContainText(
      "Drop files or folders into the active Vault",
    );
    await expect(page.getByTestId("kveria-explorer-dropzone")).toBeVisible();

    await page.evaluate(() => {
      const explorerEl = document.querySelector(
        '[data-testid="kveria-vault-explorer"]',
      );
      if (explorerEl === null) {
        throw new Error("Missing explorer");
      }
      const dt = new DataTransfer();
      dt.items.add(
        new File(
          ["# Imported Note\n\nBody from OS drag.\n"],
          "imported-note.md",
          {
            type: "text/markdown",
          },
        ),
      );
      explorerEl.dispatchEvent(
        new DragEvent("dragleave", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    // Root overlay must stay visible after a child dragleave (depth counter).
    await expect(overlayEn).toBeVisible();

    await page.evaluate(() => {
      const explorerEl = document.querySelector(
        '[data-testid="kveria-vault-explorer"]',
      );
      if (explorerEl === null) {
        throw new Error("Missing explorer");
      }
      const dt = new DataTransfer();
      dt.items.add(
        new File(
          ["# Imported Note\n\nBody from OS drag.\n"],
          "imported-note.md",
          {
            type: "text/markdown",
          },
        ),
      );
      explorerEl.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(page.getByTestId("kveria-drop-overlay")).toHaveCount(0);
    await expect(page.getByTestId("kveria-explorer-dropzone")).toHaveCount(0);
    await expect(page.getByTestId("kveria-drop-import-notice")).toContainText(
      "Imported 1 file(s) into the Vault.",
    );
    await expect(
      explorer.getByRole("button", { name: "imported-note.md" }),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-notes"),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".kveria-editor-viewport")).toContainText(
      "Imported from OS drop.",
    );

    // Dropped folder attaches as SourceRef in place via the same IPC/bridge path.
    await page.evaluate(() => {
      const host = window as unknown as {
        __kveriaDropPaths?: Record<string, string>;
      };
      if (host.__kveriaDropPaths !== undefined) {
        host.__kveriaDropPaths["reading-list"] =
          "/mock-drop/folders/reading-list";
      }
      const main = document.querySelector(
        '[data-testid="kveria-workbench-shell"] main',
      );
      if (main === null) {
        throw new Error("Missing workbench main area");
      }
      const dt = new DataTransfer();
      dt.items.add(new File([], "reading-list"));
      main.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      main.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(page.getByTestId("kveria-drop-overlay")).toBeVisible();
    await page.evaluate(() => {
      const main = document.querySelector(
        '[data-testid="kveria-workbench-shell"] main',
      );
      if (main === null) {
        throw new Error("Missing workbench main area");
      }
      const dt = new DataTransfer();
      dt.items.add(new File([], "reading-list"));
      main.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(page.getByTestId("kveria-drop-overlay")).toHaveCount(0);
    await expect(page.getByTestId("kveria-drop-import-notice")).toContainText(
      "Attached 1 folder(s) as Vault sources.",
    );
    await expect(
      explorer.getByRole("button", { name: /reading-list/ }).first(),
    ).toBeVisible();

    // Dropping a supported image onto the note editor still inserts an attachment and never imports via OS drop.
    const importsBeforeImageDrop = await page.evaluate(
      () =>
        (
          window as unknown as {
            __kveriaDropLog?: { imports: RecordedDropImportRequest[] };
          }
        ).__kveriaDropLog?.imports.length ?? 0,
    );
    await page.locator(".kveria-editor-viewport .cm-content").click();
    await page.evaluate(() => {
      const viewport = document.querySelector(".kveria-editor-viewport");
      const root = (viewport as HTMLElement | null)?.shadowRoot ?? viewport;
      const contentEl = root?.querySelector(".cm-content");
      if (contentEl === null || contentEl === undefined) {
        throw new Error("Missing .cm-content element");
      }
      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
        0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      ]);
      const file = new File([pngBytes], "diagram.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      contentEl.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(explorer).toContainText("diagram.png");
    const importsAfterImageDrop = await page.evaluate(
      () =>
        (
          window as unknown as {
            __kveriaDropLog?: { imports: RecordedDropImportRequest[] };
          }
        ).__kveriaDropLog?.imports.length ?? 0,
    );
    expect(importsAfterImageDrop).toBe(importsBeforeImageDrop);

    // Switch to zh-CN and verify localized overlay + too-large alert copy.
    await page.getByTestId("kveria-ribbon-settings").click();
    const settingsDialog = page.getByTestId("kveria-settings-dialog");
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByTestId("kveria-settings-nav-appearance").click();
    await settingsDialog.getByLabel("Interface Language").selectOption("zh-CN");
    await page.keyboard.press("Escape");
    await expect(settingsDialog).not.toBeVisible();

    await page.evaluate(() => {
      const shell = document.querySelector(
        '[data-testid="kveria-workbench-shell"]',
      );
      if (shell === null) {
        throw new Error("Missing workbench shell");
      }
      const host = window as unknown as {
        __kveriaDropPaths?: Record<string, string>;
      };
      if (host.__kveriaDropPaths !== undefined) {
        host.__kveriaDropPaths["too-big.bin"] = "/mock-drop/too-big.bin";
      }
      const dt = new DataTransfer();
      dt.items.add(new File(["oversized"], "too-big.bin"));
      shell.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      shell.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    const overlayZh = page.getByTestId("kveria-drop-overlay");
    await expect(overlayZh).toBeVisible();
    await expect(overlayZh).toContainText("将文件或文件夹拖放到当前 Vault");
    await page.evaluate(() => {
      const shell = document.querySelector(
        '[data-testid="kveria-workbench-shell"]',
      );
      if (shell === null) {
        throw new Error("Missing workbench shell");
      }
      const dt = new DataTransfer();
      dt.items.add(new File(["oversized"], "too-big.bin"));
      shell.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(page.getByTestId("kveria-drop-overlay")).toHaveCount(0);
    await expect(page.getByTestId("kveria-drop-import-error")).toContainText(
      "一个或多个拖放文件超过了导入大小限制。",
    );

    // Escape clears an active overlay.
    await page.evaluate(() => {
      const shell = document.querySelector(
        '[data-testid="kveria-workbench-shell"]',
      );
      if (shell === null) {
        throw new Error("Missing workbench shell");
      }
      const dt = new DataTransfer();
      dt.items.add(new File(["x"], "escape.md", { type: "text/markdown" }));
      shell.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
    await expect(page.getByTestId("kveria-drop-overlay")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("kveria-drop-overlay")).toHaveCount(0);

    const dropLog = await page.evaluate(
      () =>
        (
          window as unknown as {
            __kveriaDropLog?: { imports: RecordedDropImportRequest[] };
          }
        ).__kveriaDropLog ?? { imports: [] },
    );
    expect(dropLog.imports.map((entry) => entry.items[0]?.path)).toEqual([
      "/mock-drop/imported-note.md",
      "/mock-drop/folders/reading-list",
      "/mock-drop/too-big.bin",
    ]);
    expect(dropLog.imports[1]?.folderAccess).toBe("read-write");
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("14. Graph & Canvas settings update live, validate unsafe CSS, persist across reload, localize zh-CN, and reset", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page, { persistProfile: true });
    await completeOnboardingToQuickstart(page);

    await page.getByTestId("kveria-ribbon-graph").click();
    const graphPanel = page.getByTestId("kveria-vault-graph-view");
    await expect(graphPanel).toBeVisible();
    const graphCanvas = graphPanel.getByTestId("kveria-vault-graph-canvas");
    const initialSurfaceId = await getGraphSurfaceId(graphPanel);
    await waitForGraphSettled(page, initialSurfaceId);
    const initialConfigKey = await graphCanvas.getAttribute(
      "data-graph-config-key",
    );
    const guideNode = graphPanel.getByTestId(
      "kveria-graph-node-item:note-quickstart-guide",
    );
    await expect(guideNode).toHaveAttribute("data-node-radius", "13");

    await page.getByTestId("kveria-ribbon-settings").click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-graph").click();
    const section = dialog.getByTestId("kveria-settings-section-graph");
    await expect(section).toBeVisible();
    await expect(section).toContainText("Graph & Canvas");
    await expect(section.getByTestId("kveria-graph-preview")).toBeVisible();

    // Preset, node size, color validation, background pattern and Canvas/Ink update live.
    const presetSelect = section.getByTestId(
      "kveria-graph-physics-preset-select",
    );
    await expect(presetSelect).toHaveValue("balanced");
    await presetSelect.selectOption("compact");
    await expect(presetSelect).toHaveValue("compact");
    await expect(graphCanvas).toHaveAttribute(
      "data-graph-physics-preset",
      "compact",
    );

    const l0SizeInput = section.getByTestId("kveria-graph-node-l0-size");
    await l0SizeInput.fill("19");
    await expect(guideNode).toHaveAttribute("data-node-radius", "19");

    const colorInput = section.getByTestId("kveria-graph-color-node-document");
    await colorInput.fill("url(https://evil.example/style.css)");
    await expect(
      section.getByTestId("kveria-graph-color-node-document-error"),
    ).toBeVisible();
    await colorInput.fill("#ffaa00");
    await expect(
      section.getByTestId("kveria-graph-color-node-document-error"),
    ).toHaveCount(0);
    await expect(
      section.getByTestId("kveria-graph-color-node-document-swatch"),
    ).toHaveAttribute("style", /background-color/);

    await section
      .getByTestId("kveria-graph-background-pattern")
      .selectOption("grid");
    await expect(graphCanvas).toHaveAttribute(
      "data-graph-background-pattern",
      "grid",
    );
    await section.getByTestId("kveria-graph-background-opacity").fill("0.6");
    await section.getByTestId("kveria-canvas-grid-size").fill("32");
    await section.getByTestId("kveria-ink-pen-size").fill("4");

    const updatedConfigKey = await graphCanvas.getAttribute(
      "data-graph-config-key",
    );
    expect(updatedConfigKey).not.toBe(initialConfigKey);
    await expect(
      section.getByTestId("kveria-graph-preview-summary"),
    ).toContainText("Compact");
    await expect(
      section.getByTestId("kveria-graph-preview-summary"),
    ).toContainText("Grid only");

    const updatedSurfaceId = await getGraphSurfaceId(graphPanel);
    await waitForGraphSettled(page, updatedSurfaceId);
    const mockLogBeforeReload = await readMockLog(page);
    const persistedUpdate = mockLogBeforeReload.profileUpdates.find(
      (update) =>
        typeof update.appearance === "object" &&
        update.appearance !== null &&
        "graph" in (update.appearance as Record<string, unknown>),
    );
    expect(persistedUpdate).toBeDefined();

    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    // Reload restores persisted profile Graph/Canvas values from the host store.
    await page.reload();
    await expect(
      page.locator('[data-testid="kveria-workbench-shell"]'),
    ).toBeVisible();
    const reloadedProfile = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaE2eProfile");
      return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
    });
    expect(reloadedProfile).not.toBeNull();
    const reloadedAppearance = reloadedProfile?.appearance as
      Record<string, unknown> | undefined;
    const reloadedGraph = reloadedAppearance?.graph as
      Record<string, unknown> | undefined;
    const reloadedCanvas = reloadedAppearance?.canvas as
      Record<string, unknown> | undefined;
    expect(reloadedGraph?.physics).toMatchObject({ preset: "compact" });
    expect(reloadedCanvas?.gridSize).toBe(32);

    await page.getByTestId("kveria-ribbon-settings").click();
    const reloadedDialog = page.getByTestId("kveria-settings-dialog");
    await expect(reloadedDialog).toBeVisible();
    await reloadedDialog.getByTestId("kveria-settings-nav-graph").click();
    const reloadedSection = reloadedDialog.getByTestId(
      "kveria-settings-section-graph",
    );
    await expect(
      reloadedSection.getByTestId("kveria-graph-physics-preset-select"),
    ).toHaveValue("compact");
    await expect(
      reloadedSection.getByTestId("kveria-graph-node-l0-size"),
    ).toHaveValue("19");
    await expect(
      reloadedSection.getByTestId("kveria-graph-background-pattern"),
    ).toHaveValue("grid");
    await expect(
      reloadedSection.getByTestId("kveria-canvas-grid-size"),
    ).toHaveValue("32");
    await expect(
      reloadedSection.getByTestId("kveria-ink-pen-size"),
    ).toHaveValue("4");

    // zh-CN localization for the Graph & Canvas section.
    await reloadedDialog.getByTestId("kveria-settings-nav-appearance").click();
    await reloadedDialog.getByLabel("Interface Language").selectOption("zh-CN");
    await reloadedDialog.getByTestId("kveria-settings-nav-graph").click();
    await expect(
      reloadedDialog.getByTestId("kveria-settings-section-graph"),
    ).toContainText("图谱与画布");
    await expect(
      reloadedDialog.getByTestId("kveria-graph-physics-preset-select"),
    ).toHaveValue("compact");

    // Reset restores built-in defaults for both Graph and Canvas.
    await reloadedDialog.getByTestId("kveria-graph-reset").click();
    await expect(
      reloadedDialog.getByTestId("kveria-graph-physics-preset-select"),
    ).toHaveValue("balanced");
    await expect(
      reloadedDialog.getByTestId("kveria-graph-node-l0-size"),
    ).toHaveValue("13");
    await expect(
      reloadedDialog.getByTestId("kveria-graph-background-pattern"),
    ).toHaveValue("decorative");
    await expect(
      reloadedDialog.getByTestId("kveria-canvas-grid-size"),
    ).toHaveValue("24");
    await expect(reloadedDialog.getByTestId("kveria-ink-pen-size")).toHaveValue(
      "2",
    );

    await page.keyboard.press("Escape");
    await expect(reloadedDialog).not.toBeVisible();
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("KVR-0111 applies token-only plugin themes in Settings Appearance, persists across reload, and falls back with localized warning on disable/invalid", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installDeterministicKveriaBridge(page, { persistProfile: true });
    await page.addInitScript((themeTemplate) => {
      const host = window as unknown as {
        kveria?: Record<string, unknown>;
      };
      const bridge = host.kveria;
      if (bridge === undefined) {
        return;
      }
      const readMode = (): "active" | "disabled" | "invalid" => {
        const raw = localStorage.getItem("__kveriaE2eThemeMode");
        return raw === "disabled" || raw === "invalid" ? raw : "active";
      };
      const buildPluginItem = () => {
        const mode = readMode();
        const enabled = mode !== "disabled";
        return {
          pluginId: "com.example.theme",
          name: "Aurora Theme Plugin",
          version: "1.0.0",
          runtime: "js-utility",
          license: "Apache-2.0",
          bundleSha256: "d".repeat(64),
          manifestSha256: "e".repeat(64),
          trustLevel: "verified-local",
          enabled,
          status: enabled ? "active" : "disabled",
          lifecycleState: enabled ? "active" : "disabled",
          runtimeHealth: enabled ? "ready" : "unregistered",
          requestedCapabilities: ["ui:theme"],
          grantedCapabilities: enabled ? ["ui:theme"] : [],
          consentSummary: [],
          updatedAt: "2026-12-19T12:00:00.000Z",
        };
      };
      const cloneTheme = (): Record<string, unknown> =>
        JSON.parse(JSON.stringify(themeTemplate)) as Record<string, unknown>;
      const buildCatalog = () => {
        const mode = readMode();
        const theme = cloneTheme();
        if (mode === "invalid") {
          const light = theme.light as Record<string, unknown>;
          const surfaces = light.surfaces as Record<string, unknown>;
          const text = light.text as Record<string, unknown>;
          text.primary = surfaces.window;
        }
        return {
          catalog: {
            llmProviders: [],
            fileViewers: [],
            ingestors: [],
            tools: [],
            graphDefaults: [],
            canvasNodes: [],
            workflowNodes: [],
            motionNodes: [],
            themes:
              mode === "disabled"
                ? []
                : [
                    {
                      pluginId: "com.example.theme",
                      pluginName: "Aurora Theme Plugin",
                      pluginVersion: "1.0.0",
                      runtime: "js-utility",
                      theme,
                      grantedCapabilities: ["ui:theme"],
                    },
                  ],
          },
          viewerHints: [],
        };
      };
      bridge.listPlugins = () =>
        Promise.resolve({
          profileId: "default",
          globalPluginsEnabled: true,
          airGapped: false,
          plugins: [buildPluginItem()],
        });
      bridge.getActivePluginContributions = () =>
        Promise.resolve(buildCatalog());
      bridge.enablePlugin = () => {
        localStorage.setItem("__kveriaE2eThemeMode", "active");
        return Promise.resolve({
          pluginId: "com.example.theme",
          status: "active",
          plugin: buildPluginItem(),
        });
      };
      bridge.disablePlugin = () => {
        localStorage.setItem("__kveriaE2eThemeMode", "disabled");
        return Promise.resolve({
          pluginId: "com.example.theme",
          status: "disabled",
          runtimeHealth: "unregistered",
          plugin: buildPluginItem(),
        });
      };
    }, EXAMPLE_THEME_CONTRIBUTION);
    await completeOnboardingToQuickstart(page);

    await page.getByRole("button", { name: "Settings & Plugins" }).click();
    const dialog = page.getByTestId("kveria-settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-settings-nav-appearance").click();

    // Plugin themes section lists active granted theme with source badge + swatches.
    const pluginSection = dialog.getByTestId("kveria-plugin-themes-section");
    await expect(pluginSection).toBeVisible();
    await expect(pluginSection).toContainText("Plugin Themes");
    const auroraOption = pluginSection.locator(
      '[data-plugin-theme-id="aurora"]',
    );
    await expect(auroraOption).toBeVisible();
    await expect(auroraOption).toContainText("Aurora Paper");
    await expect(auroraOption).toContainText("From Aurora Theme Plugin");
    await expect(auroraOption).toContainText("Light & Dark");
    await expect(auroraOption).toHaveAttribute("aria-pressed", "false");
    await auroraOption.click();
    await expect(auroraOption).toHaveAttribute("aria-pressed", "true");
    await expect(
      dialog.getByTestId("kveria-theme-option-light"),
    ).toHaveAttribute("aria-pressed", "false");

    // Tokens compile to existing host CSS variables and apply live.
    await expect(page.locator("html")).toHaveAttribute(
      "data-plugin-theme",
      "plugin:com.example.theme:aurora",
    );
    const applied = await page.evaluate(() => {
      const root = document.documentElement;
      return {
        surface: root.style.getPropertyValue("--md-surface").trim(),
        accent: root.style.getPropertyValue("--accent-primary").trim(),
        bodyBg: getComputedStyle(document.body).backgroundColor,
        datasetTheme: root.dataset.theme,
      };
    });
    expect(applied.surface).toBe("#f7f8fb");
    expect(applied.accent).toBe("#1d4ed8");
    expect(applied.datasetTheme).toBe("light");
    expect(applied.bodyBg).toBe("rgb(247, 248, 251)");
    const persistedProfile = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaE2eProfile");
      return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
    });
    expect(
      (persistedProfile?.appearance as Record<string, unknown> | undefined)
        ?.themeId,
    ).toBe("plugin:com.example.theme:aurora");

    // zh-CN localized labels for plugin theme list/source/appearance.
    await dialog.getByLabel("Interface Language").selectOption("zh-CN");
    await expect(pluginSection).toContainText("插件主题");
    await expect(auroraOption).toContainText("来自 Aurora Theme Plugin");
    await expect(auroraOption).toContainText("浅色与深色");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    // Reload restores persisted plugin theme selection + active tokens.
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-plugin-theme",
      "plugin:com.example.theme:aurora",
    );
    const reloadedVars = await page.evaluate(() => ({
      surface: document.documentElement.style
        .getPropertyValue("--md-surface")
        .trim(),
      accent: document.documentElement.style
        .getPropertyValue("--accent-primary")
        .trim(),
    }));
    expect(reloadedVars).toEqual({ surface: "#f7f8fb", accent: "#1d4ed8" });

    // prefers-reduced-motion disables the plugin theme motion duration scale.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-plugin-theme",
      "plugin:com.example.theme:aurora",
    );
    const reducedScale = await page.evaluate(() =>
      document.documentElement.style
        .getPropertyValue("--kveria-motion-scale")
        .trim(),
    );
    expect(reducedScale).toBe("0");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-plugin-theme",
      "plugin:com.example.theme:aurora",
    );

    // Disabling the plugin removes theme contributions immediately and falls back with warning.
    await page.getByTestId("kveria-ribbon-settings").click();
    const reloadedDialog = page.getByTestId("kveria-settings-dialog");
    await expect(reloadedDialog).toBeVisible();
    await reloadedDialog.getByTestId("kveria-settings-nav-plugins").click();
    const toggle = reloadedDialog.getByRole("switch", {
      name: /Aurora Theme Plugin/,
    });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-plugin-theme",
      /.*/,
    );
    await expect(page.getByTestId("kveria-plugin-theme-warning")).toContainText(
      "所选插件主题不可用，已改用内置主题。",
    );
    const fallbackVars = await page.evaluate(() => ({
      surface: document.documentElement.style
        .getPropertyValue("--md-surface")
        .trim(),
      theme: document.documentElement.dataset.theme,
    }));
    expect(fallbackVars.surface).toBe("");
    expect(fallbackVars.theme).toBe("light");

    // Re-enable restores the theme; invalid descriptor falls back with warning.
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("html")).toHaveAttribute(
      "data-plugin-theme",
      "plugin:com.example.theme:aurora",
    );
    await page.evaluate(() => {
      localStorage.setItem("__kveriaE2eThemeMode", "invalid");
    });
    await page.reload();
    await expect(page.getByTestId("kveria-plugin-theme-warning")).toContainText(
      "所选插件主题不可用，已改用内置主题。",
    );
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-plugin-theme",
      /.*/,
    );
    const invalidVars = await page.evaluate(() => ({
      surface: document.documentElement.style
        .getPropertyValue("--md-surface")
        .trim(),
      theme: document.documentElement.dataset.theme,
    }));
    expect(invalidVars.surface).toBe("");
    expect(invalidVars.theme).toBe("light");

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
