import { expect, test, type Page } from "@playwright/test";

interface AttachedErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
}

function attachErrorTracker(page: Page): AttachedErrorTracker {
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

interface CanvasSnapshot {
  readonly surfaceId: string;
  readonly runtime: {
    readonly documentId: string;
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly strokeCount: number;
    readonly dirty: boolean;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    readonly toolMode: string;
    readonly activeLayerId: string;
    readonly selectedStrokeIds: readonly string[];
    readonly layers: readonly {
      readonly id: string;
      readonly visible: boolean;
      readonly locked: boolean;
      readonly opacity: number;
    }[];
    readonly viewport: {
      readonly panX: number;
      readonly panY: number;
      readonly zoom: number;
      readonly width: number;
      readonly height: number;
      readonly translation: {
        readonly x: number;
        readonly y: number;
        readonly zoom: number;
      };
    };
    readonly document: {
      readonly id: string;
      readonly title?: string;
      readonly nodes: readonly {
        readonly id: string;
        readonly type: string;
        readonly position: { readonly x: number; readonly y: number };
        readonly size: { readonly width: number; readonly height: number };
        readonly data: Record<string, unknown>;
      }[];
      readonly edges: readonly {
        readonly id: string;
        readonly source: string;
        readonly target: string;
        readonly label?: string;
      }[];
      readonly strokes: readonly {
        readonly id: string;
        readonly tool: string;
        readonly points: readonly (readonly number[])[];
        readonly color: string;
        readonly layerId: string;
      }[];
    };
  } | null;
  readonly canvas: {
    readonly themeMode: string;
    readonly layerIds: readonly string[];
  } | null;
  readonly themeMode: string | null;
}

async function installCanvasAgentBridge(
  page: Page,
  options: { readonly locale?: "en" | "zh-CN"; readonly theme?: string } = {},
): Promise<void> {
  await page.addInitScript((initOptions) => {
    const FILES_KEY = "__kveriaCanvasE2eFiles";
    const PROFILE_KEY = "__kveriaCanvasE2eProfile";
    const externalListeners = new Set<(event: unknown) => void>();
    const agentListeners = new Set<(event: Record<string, unknown>) => void>();
    const callLog: string[] = [];
    const agentRequests: Array<Record<string, unknown>> = [];
    const agentApprovals: Array<Record<string, unknown>> = [];
    let agentRunSeq = 0;
    let activeAgentRun: {
      readonly runId: string;
      readonly sessionId: string;
      readonly canvasPath: string | null;
      readonly deny: boolean;
      step: number;
      readonly toolIds: { add: string; edge: string; update: string };
    } | null = null;
    const emitAgentEvent = (event: Record<string, unknown>): void => {
      for (const listener of [...agentListeners]) {
        listener(event);
      }
    };
    const emitCanvasExternalChange = (filePath: string): void => {
      const event = {
        vaultId: "canvas-vault",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: filePath,
            action: "modified",
            osFileId: null,
            firstTimestampMs: Date.now(),
            lastTimestampMs: Date.now(),
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: new Date().toISOString(),
      };
      for (const listener of [...externalListeners]) {
        listener(event);
      }
    };
    const updateCanvasFile = (
      filePath: string,
      mutate: (doc: Record<string, unknown>) => void,
    ): void => {
      const files = readFiles();
      const raw = files[filePath];
      if (raw === undefined) {
        return;
      }
      const doc = JSON.parse(raw) as Record<string, unknown>;
      mutate(doc);
      files[filePath] = JSON.stringify(doc);
      writeFiles(files);
      emitCanvasExternalChange(filePath);
    };
    const addedNodeIds = ["note-agent-1", "note-agent-2", "evidence-agent-1"];
    const runIdNumber = (runId: string): string => {
      const parts = runId.split("-");
      return parts[parts.length - 1] ?? "1";
    };

    const manifest = {
      schemaVersion: 1,
      id: "canvas-vault",
      name: "Canvas Vault",
      createdAt: "2026-12-19T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "active-folder",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "/canvas-vault",
          includeGlobs: ["**/*.md", "**/*.kvcanvas"],
          excludeGlobs: ["**/.git/**"],
          access: "read-write",
        },
      ],
    };

    const readFiles = (): Record<string, string> => {
      const raw = localStorage.getItem(FILES_KEY);
      if (raw === null) {
        return {};
      }
      try {
        return JSON.parse(raw) as Record<string, string>;
      } catch {
        return {};
      }
    };
    const writeFiles = (files: Record<string, string>): void => {
      localStorage.setItem(FILES_KEY, JSON.stringify(files));
    };
    if (localStorage.getItem(FILES_KEY) === null) {
      writeFiles({
        "/canvas-vault/quickstart-note.md":
          "# Quickstart note\n\nGrounded canvas reference note.",
      });
    }
    const sha256Hex = async (text: string): Promise<string> => {
      const bytes = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    };
    const defaultProfile = () => ({
      schemaVersion: 1,
      id: "default",
      locale: initOptions.locale ?? "en",
      theme: initOptions.theme ?? "light",
      vimPreviewEnabled: false,
      keymapOverrides: {},
      recentVaultIds: ["canvas-vault"],
      createdAt: "2026-12-19T00:00:00.000Z",
    });

    const bridge = {
      getProfile() {
        const storedRaw = localStorage.getItem(PROFILE_KEY);
        const profile =
          storedRaw !== null
            ? (JSON.parse(storedRaw) as Record<string, unknown>)
            : defaultProfile();
        return Promise.resolve({
          profile,
          activeVault: {
            manifest,
            manifestPath: "/canvas-vault/canvas-vault.vault.jsonc",
          },
          paths: { profilesDir: "/mock-config/profiles" },
          isFirstLaunch: false,
        });
      },
      updateProfile(request: Record<string, unknown>) {
        const storedRaw = localStorage.getItem(PROFILE_KEY);
        const previous =
          storedRaw !== null
            ? (JSON.parse(storedRaw) as Record<string, unknown>)
            : defaultProfile();
        const next = { ...previous, ...request };
        localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
        return Promise.resolve({ profile: next });
      },
      scanVaultTree() {
        const files = readFiles();
        const children = Object.keys(files)
          .sort((a, b) => a.localeCompare(b))
          .map((filePath) => {
            const name = filePath.split("/").pop() ?? filePath;
            const kind = filePath.toLowerCase().endsWith(".md")
              ? "note"
              : "canvas";
            return {
              id: `node:notes:${filePath}`,
              parentId: "node:notes:root",
              name,
              path: filePath,
              kind,
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              ...(kind === "note"
                ? {
                    documentText:
                      "# Quickstart note\n\nGrounded canvas reference note.",
                  }
                : {}),
            };
          });
        return Promise.resolve({
          vaultId: "canvas-vault",
          nodes: [
            {
              id: "node:notes:root",
              parentId: null,
              name: "Notes",
              path: "/canvas-vault",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              expanded: true,
              children,
            },
          ],
        });
      },
      createCanvas(request: {
        readonly fileName: string;
        readonly parentDir?: string;
        readonly content?: string;
        readonly autoRenameOnCollision?: boolean;
      }) {
        callLog.push(`create:${request.fileName}`);
        const files = readFiles();
        const dir = request.parentDir ?? "/canvas-vault";
        const baseName = request.fileName.toLowerCase().endsWith(".kvcanvas")
          ? request.fileName
          : `${request.fileName}.kvcanvas`;
        let finalName = baseName;
        let seq = 1;
        while (
          request.autoRenameOnCollision !== false &&
          Object.prototype.hasOwnProperty.call(files, `${dir}/${finalName}`)
        ) {
          finalName = baseName.replace(/\.kvcanvas$/, ` ${seq}.kvcanvas`);
          seq += 1;
        }
        const filePath = `${dir}/${finalName}`;
        const content =
          request.content ??
          JSON.stringify({
            format: "kveria.canvas",
            schemaVersion: 2,
            id: "canvas-created",
            nodes: [],
            edges: [],
            layers: [
              {
                id: "layer-background",
                name: "Background",
                order: 0,
                visible: true,
                locked: false,
                opacity: 1,
              },
              {
                id: "layer-default",
                name: "Default",
                order: 1,
                visible: true,
                locked: false,
                opacity: 1,
              },
              {
                id: "layer-foreground",
                name: "Foreground Ink",
                order: 2,
                visible: true,
                locked: false,
                opacity: 1,
              },
            ],
            resources: [],
            strokes: [],
          });
        files[filePath] = content;
        writeFiles(files);
        return Promise.resolve({
          vaultId: "canvas-vault",
          filePath,
          sourceRefId: "notes",
          relativePath: finalName,
        });
      },
      async exportCanvas(request: {
        readonly format: string;
        readonly fileName: string;
        readonly content: string;
        readonly encoding: "utf8" | "base64";
        readonly autoRenameOnCollision?: boolean;
      }) {
        callLog.push(`export:${request.format}:${request.fileName}`);
        const files = readFiles();
        const dir = "/canvas-vault";
        const extensionByFormat: Record<string, string> = {
          kvcanvas: ".kvcanvas",
          canvas: ".canvas",
          markdown: ".md",
          mermaid: ".mmd",
          svg: ".svg",
          png: ".png",
          "animated-svg": ".svg",
          video: ".webm",
          pdf: ".pdf",
          html: ".html",
          excalidraw: ".excalidraw",
          drawio: ".drawio",
        };
        const extension = extensionByFormat[request.format] ?? "";
        const baseName = request.fileName.toLowerCase().endsWith(extension)
          ? request.fileName
          : `${request.fileName}${extension}`;
        let finalName = baseName;
        let seq = 1;
        while (
          request.autoRenameOnCollision !== false &&
          Object.prototype.hasOwnProperty.call(files, `${dir}/${finalName}`)
        ) {
          finalName = baseName.replace(/(\.[^.]+)$/, ` ${seq}$1`);
          seq += 1;
        }
        const filePath = `${dir}/${finalName}`;
        files[filePath] = request.content;
        writeFiles(files);
        return {
          vaultId: "canvas-vault",
          filePath,
          sourceRefId: "notes",
          relativePath: finalName,
          fileName: finalName,
          format: request.format,
          byteSize: new TextEncoder().encode(request.content).length,
          sha256: await sha256Hex(request.content),
          renamed: finalName !== request.fileName,
        };
      },
      async readCanvas(request: { readonly filePath: string }) {
        callLog.push(`read:${request.filePath}`);
        const files = readFiles();
        const content = files[request.filePath];
        if (content === undefined) {
          const error = new Error(
            `Canvas missing: ${request.filePath}`,
          ) as Error & {
            code: string;
          };
          error.code = "FILE_NOT_FOUND";
          throw error;
        }
        return {
          vaultId: "canvas-vault",
          filePath: request.filePath,
          content,
          byteSize: new TextEncoder().encode(content).length,
          mtimeMs: Date.now(),
          sha256: await sha256Hex(content),
          readOnly: false,
          sourceRefId: "notes",
        };
      },
      async saveCanvas(request: {
        readonly filePath: string;
        readonly content: string;
        readonly expectedSha256?: string;
      }) {
        callLog.push(`save:${request.filePath}`);
        const files = readFiles();
        const existing = files[request.filePath];
        if (request.expectedSha256 !== undefined) {
          if (existing === undefined) {
            return {
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "file_missing",
              vaultId: "canvas-vault",
              filePath: request.filePath,
              currentSha256: null,
              diskExists: false,
              reconciled: false,
            };
          }
          const currentSha = await sha256Hex(existing);
          if (currentSha !== request.expectedSha256) {
            return {
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "hash_mismatch",
              vaultId: "canvas-vault",
              filePath: request.filePath,
              currentSha256: currentSha,
              diskExists: true,
              reconciled: false,
            };
          }
        }
        files[request.filePath] = request.content;
        writeFiles(files);
        const sha256 = await sha256Hex(request.content);
        return {
          ok: true,
          conflict: false,
          vaultId: "canvas-vault",
          filePath: request.filePath,
          byteSize: new TextEncoder().encode(request.content).length,
          sha256,
          reconciled: true,
        };
      },
      onVaultExternalChange(listener: (event: unknown) => void) {
        externalListeners.add(listener);
        return () => externalListeners.delete(listener);
      },
      onPtyData() {
        return () => undefined;
      },
      onPtyExit() {
        return () => undefined;
      },
      async readNote(request: { readonly filePath: string }) {
        const files = readFiles();
        const content = files[request.filePath] ?? "";
        return {
          vaultId: "canvas-vault",
          filePath: request.filePath,
          content,
          byteSize: new TextEncoder().encode(content).length,
          sha256: await sha256Hex(content),
          readOnly: false,
          sourceRefId: "notes",
        };
      },
      listAgentSessions() {
        return Promise.resolve({ vaultId: "canvas-vault", sessions: [] });
      },
      cancelAgentRun(request: { readonly runId: string }) {
        return Promise.resolve({ runId: request.runId, cancelled: true });
      },
      startAgentRun(request: Record<string, unknown>) {
        agentRunSeq += 1;
        const runId = `run-canvas-${agentRunSeq}`;
        const sessionId =
          typeof request.sessionId === "string"
            ? request.sessionId
            : "sess-canvas-main";
        const now = "2026-12-19T08:00:00.000Z";
        const question =
          typeof request.question === "string" ? request.question : "";
        const context =
          typeof request.canvasContext === "object" &&
          request.canvasContext !== null
            ? (request.canvasContext as Record<string, unknown>)
            : null;
        agentRequests.push({
          question,
          canvasContext: context,
          locale: initOptions.locale ?? "en",
        });
        const canvasPath =
          context !== null && typeof context.filePath === "string"
            ? context.filePath
            : null;
        const deny = question.toLowerCase().includes("deny");
        activeAgentRun = {
          runId,
          sessionId,
          canvasPath,
          deny,
          step: 0,
          toolIds: {
            add: `tc-add-${agentRunSeq}`,
            edge: `tc-edge-${agentRunSeq}`,
            update: `tc-update-${agentRunSeq}`,
          },
        };
        const zh = (initOptions.locale ?? "en") === "zh-CN";
        const emitApproval = (
          step: "add" | "edge" | "update",
          args: Record<string, unknown>,
          preview: {
            summary: string;
            added: number;
            updated: number;
            removed: number;
          },
        ): void => {
          const toolName =
            step === "add"
              ? "canvas_add_nodes"
              : step === "edge"
                ? "canvas_add_edges"
                : "canvas_update_node";
          const approvalId = `apr-${step}-${agentRunSeq}`;
          const toolCallId =
            step === "add"
              ? activeAgentRun!.toolIds.add
              : step === "edge"
                ? activeAgentRun!.toolIds.edge
                : activeAgentRun!.toolIds.update;
          const summaries = zh
            ? {
                add: "允许画布 Agent 工具「添加画布节点」",
                edge: "允许画布 Agent 工具「连接画布节点」",
                update: "允许画布 Agent 工具「更新画布节点」",
              }
            : {
                add: 'Allow Canvas Agent tool "Add canvas nodes"',
                edge: 'Allow Canvas Agent tool "Connect canvas nodes"',
                update: 'Allow Canvas Agent tool "Update canvas node"',
              };
          queueMicrotask(() => {
            emitAgentEvent({
              type: "tool_call",
              runId,
              vaultId: "canvas-vault",
              sessionId,
              turnId: 1,
              toolCall: {
                id: toolCallId,
                name: toolName,
                argumentsJson: JSON.stringify(args),
              },
              step: step === "add" ? 1 : step === "edge" ? 2 : 3,
              timestamp: now,
            });
            emitAgentEvent({
              type: "approval_required",
              runId,
              vaultId: "canvas-vault",
              sessionId,
              turnId: 1,
              approval: {
                approvalId,
                turnId: 1,
                operationKind: "vault_write",
                capability: "vault:write",
                trustBoundary: "vault-confined-mcp",
                toolCallId,
                toolName,
                summary: summaries[step],
                ...(canvasPath !== null ? { target: canvasPath } : {}),
                argumentsPreview: args,
                preview,
              },
              timestamp: now,
            });
          });
        };
        queueMicrotask(() => {
          emitAgentEvent({
            type: "turn_start",
            runId,
            vaultId: "canvas-vault",
            sessionId,
            turnId: 1,
            questionPreview: question.slice(0, 64),
            providerId: "builtin-local",
            model: "qwen2.5-coder",
            timestamp: now,
          });
          emitAgentEvent({
            type: "cost_estimate",
            runId,
            vaultId: "canvas-vault",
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
          queueMicrotask(() =>
            emitApproval(
              "add",
              {
                nodes: [
                  { id: "note-agent-1", type: "note" },
                  { id: "note-agent-2", type: "note" },
                  { id: "evidence-agent-1", type: "evidence" },
                ],
              },
              {
                summary: zh
                  ? "新增 3 · 更新 0 · 删除 0"
                  : "3 added · 0 updated · 0 removed",
                added: 3,
                updated: 0,
                removed: 0,
              },
            ),
          );
        });
        return Promise.resolve({
          runId,
          sessionId,
          vaultId: "canvas-vault",
          status: "running",
          startedAt: now,
        });
      },
      resolveAgentApproval(request: {
        readonly runId: string;
        readonly approvalId: string;
        readonly decision: string;
      }) {
        agentApprovals.push(request);
        const now = "2026-12-19T08:00:02.000Z";
        const run = activeAgentRun;
        if (run === null) {
          return Promise.resolve({ ...request, resolved: true });
        }
        const zh = (initOptions.locale ?? "en") === "zh-CN";
        const emitToolResult = (
          toolCallId: string,
          toolName: string,
          status: "ok" | "error" | "denied",
          outputPreview: string,
        ): void => {
          emitAgentEvent({
            type: "tool_result",
            runId: run.runId,
            vaultId: "canvas-vault",
            sessionId: run.sessionId,
            turnId: 1,
            toolCallId,
            toolName,
            status,
            outputPreview,
            durationMs: 5,
            timestamp: now,
          });
        };
        const finishTurn = (answer: string, steps: number): void => {
          queueMicrotask(() => {
            emitAgentEvent({
              type: "turn_end",
              runId: run.runId,
              vaultId: "canvas-vault",
              sessionId: run.sessionId,
              turnId: 1,
              answer,
              degradedToL0Fts5: false,
              toolLoopSteps: steps,
              zone1Sha256: "e2e-canvas-sha",
              zone1CacheHit: true,
              timestamp: now,
            });
          });
        };
        const emitFollowUpApproval = (
          nextStep: "edge" | "update",
          args: Record<string, unknown>,
          preview: {
            summary: string;
            added: number;
            updated: number;
            removed: number;
          },
        ): void => {
          const zhLabel = (initOptions.locale ?? "en") === "zh-CN";
          const nextToolName =
            nextStep === "edge" ? "canvas_add_edges" : "canvas_update_node";
          const nextToolCallId =
            nextStep === "edge" ? run.toolIds.edge : run.toolIds.update;
          const nextApprovalId = `apr-${nextStep}-${runIdNumber(run.runId)}`;
          const nextSummary = zhLabel
            ? nextStep === "edge"
              ? "允许画布 Agent 工具「连接画布节点」"
              : "允许画布 Agent 工具「更新画布节点」"
            : nextStep === "edge"
              ? 'Allow Canvas Agent tool "Connect canvas nodes"'
              : 'Allow Canvas Agent tool "Update canvas node"';
          const nextNow = "2026-12-19T08:00:03.000Z";
          queueMicrotask(() => {
            emitAgentEvent({
              type: "tool_call",
              runId: run.runId,
              vaultId: "canvas-vault",
              sessionId: run.sessionId,
              turnId: 1,
              toolCall: {
                id: nextToolCallId,
                name: nextToolName,
                argumentsJson: JSON.stringify(args),
              },
              step: nextStep === "edge" ? 2 : 3,
              timestamp: nextNow,
            });
            emitAgentEvent({
              type: "approval_required",
              runId: run.runId,
              vaultId: "canvas-vault",
              sessionId: run.sessionId,
              turnId: 1,
              approval: {
                approvalId: nextApprovalId,
                turnId: 1,
                operationKind: "vault_write",
                capability: "vault:write",
                trustBoundary: "vault-confined-mcp",
                toolCallId: nextToolCallId,
                toolName: nextToolName,
                summary: nextSummary,
                ...(run.canvasPath !== null ? { target: run.canvasPath } : {}),
                argumentsPreview: args,
                preview,
              },
              timestamp: nextNow,
            });
          });
        };
        const step = request.approvalId.startsWith("apr-add")
          ? "add"
          : request.approvalId.startsWith("apr-edge")
            ? "edge"
            : "update";
        const toolCallId =
          step === "add"
            ? run.toolIds.add
            : step === "edge"
              ? run.toolIds.edge
              : run.toolIds.update;
        const toolName =
          step === "add"
            ? "canvas_add_nodes"
            : step === "edge"
              ? "canvas_add_edges"
              : "canvas_update_node";
        if (request.decision === "deny" || run.deny) {
          queueMicrotask(() => {
            emitToolResult(
              toolCallId,
              toolName,
              "denied",
              JSON.stringify({
                error: "APPROVAL_DENIED",
                toolName,
                capability: "vault:write",
              }),
            );
            finishTurn(zh ? "已拒绝画布更改。" : "Canvas change denied.", 1);
          });
          return Promise.resolve({ ...request, resolved: true });
        }
        const canvasPath = run.canvasPath;
        const applyStep = (): void => {
          if (canvasPath === null) {
            queueMicrotask(() =>
              emitToolResult(
                toolCallId,
                toolName,
                "error",
                JSON.stringify({ error: "INVALID_CANVAS_PATH" }),
              ),
            );
            return;
          }
          if (step === "add") {
            run.step = 1;
            updateCanvasFile(canvasPath, (doc) => {
              const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
              nodes.push(
                {
                  id: "note-agent-1",
                  type: "note",
                  typeVersion: 1,
                  position: { x: 80, y: 120 },
                  size: { width: 260, height: 168 },
                  data: { title: "Agent Note", text: "Added by Agent" },
                },
                {
                  id: "note-agent-2",
                  type: "note",
                  typeVersion: 1,
                  position: { x: 400, y: 120 },
                  size: { width: 260, height: 168 },
                  data: { title: "Agent Note 2", text: "Second agent note" },
                },
                {
                  id: "evidence-agent-1",
                  type: "evidence",
                  typeVersion: 1,
                  position: { x: 80, y: 360 },
                  size: { width: 280, height: 148 },
                  data: {
                    title: "Agent Evidence",
                    text: "Grounded evidence from Agent",
                    citation: "quickstart-note.md",
                    reference: {
                      sourceRefId: "notes",
                      path: "quickstart-note.md",
                      docId: "doc-note",
                      span: {
                        charStart: 0,
                        charEnd: 16,
                        quote: "Quickstart note",
                        blockId: "chunk-0",
                      },
                      visualAnchor: {
                        anchorId: "anchor-note-1",
                        pageOrEntry: 1,
                      },
                    },
                  },
                },
              );
              doc.nodes = nodes;
            });
          } else if (step === "edge") {
            run.step = 2;
            updateCanvasFile(canvasPath, (doc) => {
              const edges = Array.isArray(doc.edges) ? doc.edges : [];
              edges.push({
                id: "edge-agent-1",
                typeVersion: 1,
                source: "note-agent-1",
                target: "note-agent-2",
                type: "default",
                label: "Agent link",
              });
              doc.edges = edges;
            });
          } else {
            run.step = 3;
            updateCanvasFile(canvasPath, (doc) => {
              const nodes = (
                Array.isArray(doc.nodes) ? doc.nodes : []
              ) as Array<Record<string, unknown>>;
              for (const node of nodes) {
                if (node.id === "note-agent-1") {
                  const data = (node.data ?? {}) as Record<string, unknown>;
                  node.data = { ...data, title: "Agent Note Updated" };
                }
              }
              doc.nodes = nodes;
            });
          }
          setTimeout(() => {
            queueMicrotask(() => {
              emitToolResult(
                toolCallId,
                toolName,
                "ok",
                JSON.stringify({
                  ok: true,
                  changed: { nodeIds: addedNodeIds, edgeIds: ["edge-agent-1"] },
                  undoCommandIds: [`canvas-cmd-${step}`],
                  preview: {
                    added: step === "add" ? 3 : step === "edge" ? 1 : 0,
                    updated: step === "update" ? 1 : 0,
                    removed: 0,
                  },
                }),
              );
              if (step === "add") {
                emitFollowUpApproval(
                  "edge",
                  {
                    edges: [
                      {
                        id: "edge-agent-1",
                        source: "note-agent-1",
                        target: "note-agent-2",
                      },
                    ],
                  },
                  {
                    summary: zh
                      ? "新增 1 · 更新 0 · 删除 0"
                      : "1 added · 0 updated · 0 removed",
                    added: 1,
                    updated: 0,
                    removed: 0,
                  },
                );
              } else if (step === "edge") {
                emitFollowUpApproval(
                  "update",
                  {
                    nodeId: "note-agent-1",
                    data: { title: "Agent Note Updated" },
                  },
                  {
                    summary: zh
                      ? "新增 0 · 更新 1 · 删除 0"
                      : "0 added · 1 updated · 0 removed",
                    added: 0,
                    updated: 1,
                    removed: 0,
                  },
                );
              } else {
                finishTurn(
                  zh
                    ? "已添加、连接并更新画布节点。"
                    : "Added, connected, and updated canvas nodes.",
                  3,
                );
              }
            });
          }, 90);
        };
        applyStep();
        return Promise.resolve({ ...request, resolved: true });
      },
      onAgentEvent(listener: (event: Record<string, unknown>) => void) {
        agentListeners.add(listener);
        return () => {
          agentListeners.delete(listener);
        };
      },
      onPanelDockedBack() {
        return () => undefined;
      },
      onWindowMaximizeChanged() {
        return () => undefined;
      },
      onVaultWatcherStatus() {
        return () => undefined;
      },
    };

    const host = window as unknown as {
      kveria?: typeof bridge;
      __kveriaCanvasCalls?: string[];
      __kveriaCanvasAgentRequests?: Array<Record<string, unknown>>;
      __kveriaCanvasAgentApprovals?: Array<Record<string, unknown>>;
      __kveriaCanvasSimulateExternalEdit?: (
        filePath: string,
        content: string,
      ) => void;
    };
    host.kveria = bridge;
    host.__kveriaCanvasCalls = callLog;
    host.__kveriaCanvasAgentRequests = agentRequests;
    host.__kveriaCanvasAgentApprovals = agentApprovals;
    host.__kveriaCanvasSimulateExternalEdit = (filePath, content) => {
      const files = readFiles();
      files[filePath] = content;
      writeFiles(files);
      const event = {
        vaultId: "canvas-vault",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: filePath,
            action: "modified",
            osFileId: null,
            firstTimestampMs: Date.now(),
            lastTimestampMs: Date.now(),
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: new Date().toISOString(),
      };
      for (const listener of [...externalListeners]) {
        listener(event);
      }
    };
  }, options);
}

async function getCanvasSnapshot(
  page: Page,
  surfaceId: string,
): Promise<CanvasSnapshot> {
  return page.evaluate((id) => {
    const registry = (
      window as unknown as {
        __kveriaCanvasPanelTestRegistry?: {
          get?: (
            key: string,
          ) => { getSnapshot?: () => CanvasSnapshot } | undefined;
        };
      }
    ).__kveriaCanvasPanelTestRegistry;
    const snapshot = registry?.get?.(id)?.getSnapshot?.();
    if (snapshot === undefined) {
      throw new Error(`Missing Canvas test hooks for surface ${id}`);
    }
    return snapshot;
  }, surfaceId);
}

async function waitForCanvasReady(page: Page): Promise<{
  readonly panel: ReturnType<Page["getByTestId"]>;
  readonly surfaceId: string;
}> {
  const panel = page.getByTestId("kveria-canvas-panel");
  await expect(panel).toBeVisible();
  const surfaceId = await panel.getAttribute("data-canvas-surface-id");
  if (surfaceId === null || surfaceId.length === 0) {
    throw new Error("Expected canvas panel surface id");
  }
  await expect
    .poll(
      async () =>
        (await getCanvasSnapshot(page, surfaceId)).runtime?.documentId,
    )
    .toBeTruthy();
  return { panel, surfaceId };
}

async function readStoredCanvasFile(
  page: Page,
  filePath: string,
): Promise<string | null> {
  return page.evaluate((path) => {
    const raw = localStorage.getItem("__kveriaCanvasE2eFiles");
    if (raw === null) {
      return null;
    }
    try {
      const files = JSON.parse(raw) as Record<string, string>;
      return files[path] ?? null;
    } catch {
      return null;
    }
  }, filePath);
}

test.describe("Canvas Agent tools, approvals, undo, and citations E2E", () => {
  test.setTimeout(180_000);

  test("Agent adds, updates, connects canvas nodes with approval, deny leaves unchanged, undo reverts, citations navigate, and zero console/CSP errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasAgentBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");

    await page.getByTestId("kveria-ribbon-canvas").click();
    const initialReady = await waitForCanvasReady(page);
    const panel = initialReady.panel;
    let surfaceId = initialReady.surfaceId;
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(0);

    // Create a note, fill selection text, and explicitly ask Agent about it.
    await page.getByTestId("kveria-canvas-add-note").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(1);
    const initialSnapshot = await getCanvasSnapshot(page, surfaceId);
    const initialNode = initialSnapshot.runtime!.document.nodes[0]!;
    const noteText = panel.getByTestId(
      `kveria-canvas-node-text-${initialNode.id}`,
    );
    await noteText.fill("Selected note for Agent");
    await noteText.blur();
    await page.getByTestId("kveria-canvas-save").click();
    await expect
      .poll(
        async () => (await getCanvasSnapshot(page, surfaceId)).runtime?.dirty,
      )
      .toBe(false);
    await page.getByTestId("kveria-canvas-ask-agent-selection").click();

    const agentPanel = page.getByTestId("kveria-agents-panel").first();
    await expect(agentPanel).toBeVisible();
    const contextChip = agentPanel.getByTestId(
      "kveria-agent-canvas-context-chip",
    );
    await expect(contextChip).toBeVisible();
    await expect(contextChip).toContainText("Selected note for Agent");

    // Send prompt and verify explicit canvasContext (selection IDs + summary) is passed.
    const composer = agentPanel.getByTestId("kveria-agent-composer-input");
    await composer.fill("Build the board");
    await agentPanel.getByTestId("kveria-agent-send-button").click();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const win = window as unknown as {
            readonly __kveriaCanvasAgentRequests?: ReadonlyArray<{
              readonly canvasContext?: {
                readonly filePath?: string;
                readonly selection?: {
                  readonly nodeIds?: readonly string[];
                  readonly summary?: string;
                };
              };
            }>;
          };
          return win.__kveriaCanvasAgentRequests?.length ?? 0;
        }),
      )
      .toBe(1);
    const capturedRequest = await page.evaluate(() => {
      const win = window as unknown as {
        readonly __kveriaCanvasAgentRequests?: ReadonlyArray<{
          readonly canvasContext?: {
            readonly filePath?: string;
            readonly selection?: {
              readonly nodeIds?: readonly string[];
              readonly summary?: string;
            };
          };
        }>;
      };
      return win.__kveriaCanvasAgentRequests?.[0] ?? null;
    });
    expect(capturedRequest?.canvasContext?.filePath).toContain(".kvcanvas");
    expect(capturedRequest?.canvasContext?.selection?.nodeIds).toContain(
      initialNode.id,
    );
    expect(capturedRequest?.canvasContext?.selection?.summary).toContain(
      "Selected note for Agent",
    );
    const canvasPath = capturedRequest!.canvasContext!.filePath!;

    // Approve add -> approve edge -> approve update; check cards, trust badges, previews.
    const addApproval = agentPanel.getByTestId(
      "kveria-agent-approval-apr-add-1",
    );
    await expect(addApproval).toBeVisible();
    await expect(
      addApproval.getByTestId("kveria-agent-approval-trust-apr-add-1"),
    ).toHaveAttribute("data-trust-boundary", "vault-confined-mcp");
    await expect(
      addApproval.getByTestId("kveria-agent-approval-trust-apr-add-1"),
    ).toContainText("[Vault-Confined MCP Tool]");
    await expect(
      addApproval.getByTestId("kveria-agent-approval-preview-apr-add-1"),
    ).toContainText("3 added");
    await addApproval
      .getByTestId("kveria-agent-approval-approve-once-apr-add-1")
      .click();

    const edgeApproval = agentPanel.getByTestId(
      "kveria-agent-approval-apr-edge-1",
    );
    await expect(edgeApproval).toBeVisible();
    await expect(
      edgeApproval.getByTestId("kveria-agent-approval-preview-apr-edge-1"),
    ).toContainText("1 added");
    await edgeApproval
      .getByTestId("kveria-agent-approval-approve-once-apr-edge-1")
      .click();

    const updateApproval = agentPanel.getByTestId(
      "kveria-agent-approval-apr-update-1",
    );
    await expect(updateApproval).toBeVisible();
    await expect(
      updateApproval.getByTestId(
        "kveria-agent-approval-allow-session-apr-update-1",
      ),
    ).toBeVisible();
    await updateApproval
      .getByTestId("kveria-agent-approval-approve-once-apr-update-1")
      .click();

    // Return from the Agents tab to the Canvas panel; watcher updates are applied to workbench state.
    await page.getByTestId("kveria-ribbon-canvas").click();
    const afterApprovals = await waitForCanvasReady(page);
    surfaceId = afterApprovals.surfaceId;
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.document.nodes
            .length,
      )
      .toBe(4);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.edgeCount,
      )
      .toBe(1);
    const snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(
      snapshot.runtime!.document.nodes.find(
        (node) => node.id === "note-agent-1",
      )?.data.title,
    ).toBe("Agent Note Updated");
    const persisted = JSON.parse(
      (await readStoredCanvasFile(page, canvasPath)) ?? "{}",
    ) as {
      readonly nodes?: Array<{
        readonly id: string;
        readonly data?: { readonly reference?: Record<string, unknown> };
      }>;
      readonly edges?: Array<{ readonly id: string }>;
    };
    expect(
      persisted.nodes?.some((node) => node.id === "evidence-agent-1"),
    ).toBe(true);
    expect(persisted.edges?.some((edge) => edge.id === "edge-agent-1")).toBe(
      true,
    );
    // Changed nodes are visually highlighted.
    await expect(
      page.locator(".react-flow__node.kveria-canvas-agent-highlighted").first(),
    ).toBeVisible();

    // Clicking the Agent-created evidence node reference navigates to the note tab (K-5 span/anchor preserved).
    await page.getByTestId("kveria-canvas-node-open-evidence-agent-1").click();
    await expect(
      page.getByTestId("kveria-topbar-tab-tab-notes"),
    ).toHaveAttribute("aria-selected", "true");

    // Return to Canvas and undo each Agent command (update, edge, add nodes).
    await page.getByTestId("kveria-ribbon-canvas").click();
    const beforeUndo = await waitForCanvasReady(page);
    surfaceId = beforeUndo.surfaceId;
    for (let index = 0; index < 3; index += 1) {
      const undoBtn = page.getByTestId("kveria-canvas-undo");
      await expect(undoBtn).toBeEnabled();
      await undoBtn.click();
      await page.waitForTimeout(120);
    }
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.document.nodes
            .length,
      )
      .toBe(1);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.edgeCount,
      )
      .toBe(0);
    const afterUndo = await getCanvasSnapshot(page, surfaceId);
    expect(afterUndo.runtime!.document.nodes[0]?.data.text).toBe(
      "Selected note for Agent",
    );

    // Deny path: reopen Agent Chat explicitly from the canvas selection, prompt, click Deny, verify unchanged.
    const fileBeforeDeny = await readStoredCanvasFile(page, canvasPath);
    await page.getByTestId("kveria-canvas-ask-agent-selection").click();
    await expect(agentPanel).toBeVisible();
    await expect(
      agentPanel.getByTestId("kveria-agent-canvas-context-chip"),
    ).toBeVisible();
    await composer.fill("Please deny adding nodes");
    await agentPanel.getByTestId("kveria-agent-send-button").click();
    const denyApproval = agentPanel.getByTestId(
      "kveria-agent-approval-apr-add-2",
    );
    await expect(denyApproval).toBeVisible();
    await denyApproval
      .getByTestId("kveria-agent-approval-deny-apr-add-2")
      .click();
    await expect(
      denyApproval.getByTestId("kveria-agent-approval-resolved-apr-add-2"),
    ).toContainText("Deny");
    await page.waitForTimeout(150);
    expect(await readStoredCanvasFile(page, canvasPath)).toBe(fileBeforeDeny);
    await page.getByTestId("kveria-ribbon-canvas").click();
    const afterDeny = await waitForCanvasReady(page);
    surfaceId = afterDeny.surfaceId;
    expect(
      (await getCanvasSnapshot(page, surfaceId)).runtime?.document.nodes.length,
    ).toBe(1);
    const approvalLog = await page.evaluate(() => {
      const win = window as unknown as {
        readonly __kveriaCanvasAgentApprovals?: ReadonlyArray<{
          readonly decision?: string;
        }>;
      };
      return win.__kveriaCanvasAgentApprovals ?? [];
    });
    expect(approvalLog.some((entry) => entry.decision === "deny")).toBe(true);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("localized zh-CN approval summary and trust badge render inline", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasAgentBridge(page, { locale: "zh-CN", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);
    await page.getByTestId("kveria-canvas-add-note").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(1);
    await page.getByTestId("kveria-canvas-ask-agent-selection").click();
    const agentPanel = page.getByTestId("kveria-agents-panel").first();
    await expect(agentPanel).toBeVisible();
    await agentPanel
      .getByTestId("kveria-agent-composer-input")
      .fill("构建画布");
    await agentPanel.getByTestId("kveria-agent-send-button").click();
    const approval = agentPanel.getByTestId("kveria-agent-approval-apr-add-1");
    await expect(approval).toBeVisible();
    await expect(approval).toContainText("允许画布 Agent 工具");
    await expect(
      approval.getByTestId("kveria-agent-approval-trust-apr-add-1"),
    ).toContainText("[Vault 受控 MCP 工具]");
    await expect(
      approval.getByTestId("kveria-agent-approval-approve-once-apr-add-1"),
    ).toContainText("允许本次");
    await approval.getByTestId("kveria-agent-approval-deny-apr-add-1").click();
    await expect(
      approval.getByTestId("kveria-agent-approval-resolved-apr-add-1"),
    ).toContainText("拒绝");
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
