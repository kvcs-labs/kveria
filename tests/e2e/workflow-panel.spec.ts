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

async function installWorkflowBridge(
  page: Page,
  options: { readonly locale?: "en" | "zh-CN"; readonly theme?: string } = {},
): Promise<void> {
  await page.addInitScript((initOptions) => {
    const FILES_KEY = "__kveriaWorkflowE2eFiles";
    const PROFILE_KEY = "__kveriaWorkflowE2eProfile";
    const FAIL_NEXT_KEY = "__kveriaWorkflowE2eFailNext";
    const runListeners = new Set<(event: unknown) => void>();
    const agentListeners = new Set<(event: Record<string, unknown>) => void>();
    const workflowAgentApprovals: Array<Record<string, unknown>> = [];
    let workflowAgentRunSeq = 0;
    let activeWorkflowAgentRun: {
      readonly runId: string;
      readonly sessionId: string;
      readonly approvalId: string;
    } | null = null;
    const emitAgentEvent = (event: Record<string, unknown>): void => {
      for (const listener of [...agentListeners]) {
        listener(event);
      }
    };
    const calls: string[] = [];
    const manifest = {
      schemaVersion: 1,
      id: "workflow-vault",
      name: "Workflow Vault",
      createdAt: "2026-12-19T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "active-folder",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "/workflow-vault",
          includeGlobs: ["**/*.md", "**/*.kvflow", "**/*.kvcanvas"],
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
      recentVaultIds: ["workflow-vault"],
      createdAt: "2026-12-19T00:00:00.000Z",
    });

    interface MockRunRecord {
      runId: string;
      workflowId: string;
      workflowName: string;
      documentSha256: string;
      engineVersion: number;
      status: "running" | "paused" | "completed" | "failed" | "cancelled";
      seed: number;
      inputs: Record<string, unknown>;
      variables: Record<string, unknown>;
      policy: Record<string, unknown>;
      startedAt: string;
      updatedAt: string;
      finishedAt: string | null;
      durationMs: number;
      usage: {
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
        costUsd: number;
      };
      error: { code: string; message: string; nodeId?: string } | null;
      output: unknown;
      nodeTraces: Array<Record<string, unknown>>;
      logs: Array<Record<string, unknown>>;
      checkpoint: null;
    }

    const runs = new Map<string, MockRunRecord>();
    const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
    let runSeq = 0;
    const emit = (event: Record<string, unknown>): void => {
      for (const listener of [...runListeners]) {
        listener(event);
      }
    };
    const clearRunTimers = (runId: string): void => {
      for (const timer of timers.get(runId) ?? []) {
        clearTimeout(timer);
      }
      timers.set(runId, []);
    };
    const schedule = (
      runId: string,
      callback: () => void,
      ms: number,
    ): void => {
      const timer = setTimeout(callback, ms);
      const list = timers.get(runId) ?? [];
      list.push(timer);
      timers.set(runId, list);
    };
    const nowIso = (): string => new Date().toISOString();
    const toStringValue = (value: unknown): string => {
      if (typeof value === "string") {
        return value;
      }
      if (typeof value === "number" || typeof value === "boolean") {
        return String(value);
      }
      if (value === null || value === undefined) {
        return "";
      }
      return JSON.stringify(value) ?? "";
    };

    const executeMockRun = (
      runId: string,
      document: Record<string, unknown>,
      inputs: Record<string, unknown>,
      resumeNodeId?: string,
    ): void => {
      const record = runs.get(runId);
      if (record === undefined) {
        return;
      }
      const nodes = (document.nodes as Array<Record<string, unknown>>) ?? [];
      const failNext = localStorage.getItem(FAIL_NEXT_KEY) === "template";
      const speed = 70;
      let index = 0;
      let previous: unknown = Object.values(inputs)[0] ?? "";
      if (resumeNodeId !== undefined) {
        const resumeIndex = nodes.findIndex((node) => node.id === resumeNodeId);
        if (resumeIndex >= 0) {
          index = resumeIndex;
          record.status = "running";
        }
        const lastSucceeded = [...record.nodeTraces]
          .reverse()
          .find((trace) => trace.status === "succeeded");
        if (
          lastSucceeded !== undefined &&
          typeof lastSucceeded.outputPreview === "string"
        ) {
          try {
            previous = JSON.parse(lastSucceeded.outputPreview) as unknown;
          } catch {
            // Keep input fallback when the preview is not JSON.
          }
        }
      }
      const step = (): void => {
        const latest = runs.get(runId);
        if (latest === undefined || latest.status !== "running") {
          return;
        }
        if (index >= nodes.length) {
          latest.status = "completed";
          latest.finishedAt = nowIso();
          latest.updatedAt = latest.finishedAt;
          latest.durationMs = 1000;
          latest.output = previous;
          emit({
            type: "run_completed",
            runId,
            workflowId: latest.workflowId,
            durationMs: latest.durationMs,
            usage: latest.usage,
            outputPreview: JSON.stringify(latest.output),
            timestamp: latest.finishedAt,
          });
          return;
        }
        const node = nodes[index] as Record<string, unknown>;
        const nodeId = String(node.id);
        const nodeType = String(node.type);
        latest.updatedAt = nowIso();
        emit({
          type: "node_started",
          runId,
          workflowId: latest.workflowId,
          nodeId,
          nodeType,
          nodeTypeVersion: 1,
          attempt: 1,
          timestamp: latest.updatedAt,
        });
        schedule(
          runId,
          () => {
            const current = runs.get(runId);
            if (current === undefined || current.status !== "running") {
              return;
            }
            if (
              failNext &&
              nodeType === "data.template" &&
              resumeNodeId === undefined
            ) {
              const failedTrace = {
                runId,
                nodeId,
                nodeType,
                nodeTypeVersion: 1,
                status: "failed",
                attempts: 1,
                cacheHit: false,
                startedAt: nowIso(),
                finishedAt: nowIso(),
                durationMs: speed,
                usage: {
                  inputTokens: 0,
                  outputTokens: 0,
                  totalTokens: 0,
                  costUsd: 0,
                },
                inputPreview: JSON.stringify({ in: previous }),
                outputPreview: "",
                artifacts: [],
                error: {
                  code: "NODE_FAILED",
                  message: "Mock template failure",
                  nodeId,
                },
              };
              current.nodeTraces.push(failedTrace);
              current.status = "failed";
              current.finishedAt = nowIso();
              current.updatedAt = current.finishedAt;
              current.error = {
                code: "NODE_FAILED",
                message: "Mock template failure",
                nodeId,
              };
              emit({
                type: "node_failed",
                runId,
                workflowId: current.workflowId,
                nodeId,
                nodeType,
                nodeTypeVersion: 1,
                attempts: 1,
                durationMs: speed,
                error: current.error,
                timestamp: current.finishedAt,
              });
              emit({
                type: "run_failed",
                runId,
                workflowId: current.workflowId,
                durationMs: current.durationMs,
                usage: current.usage,
                error: current.error,
                timestamp: current.finishedAt,
              });
              return;
            }
            const config = (node.config as Record<string, unknown>) ?? {};
            let output: unknown = previous;
            if (nodeType === "start") {
              output =
                node.config !== undefined &&
                Object.prototype.hasOwnProperty.call(config, "value")
                  ? config.value
                  : previous;
            } else if (nodeType === "data.template") {
              const template = toStringValue(config.template);
              output = template
                .replace(/\{\{\s*input\s*\}\}/g, toStringValue(previous))
                .replace(
                  /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g,
                  (_m, key: string) =>
                    key in inputs ? toStringValue(inputs[key]) : "",
                );
            }
            const usage = {
              inputTokens: 2,
              outputTokens: 3,
              totalTokens: 5,
              costUsd: 0.01,
            };
            const trace = {
              runId,
              nodeId,
              nodeType,
              nodeTypeVersion: 1,
              status: "succeeded",
              attempts: 1,
              cacheHit: false,
              startedAt: nowIso(),
              finishedAt: nowIso(),
              durationMs: speed,
              usage,
              inputPreview: JSON.stringify({ in: previous }),
              outputPreview: JSON.stringify(output),
              artifacts: [],
            };
            current.nodeTraces.push(trace);
            current.usage = {
              inputTokens: current.usage.inputTokens + usage.inputTokens,
              outputTokens: current.usage.outputTokens + usage.outputTokens,
              totalTokens: current.usage.totalTokens + usage.totalTokens,
              costUsd: current.usage.costUsd + usage.costUsd,
            };
            current.logs.push({
              runId,
              nodeId,
              level: "info",
              message: `Executed ${nodeType}`,
              timestamp: nowIso(),
            });
            current.output = output;
            previous = output;
            emit({
              type: "node_completed",
              runId,
              workflowId: current.workflowId,
              nodeId,
              nodeType,
              nodeTypeVersion: 1,
              attempts: 1,
              cacheHit: false,
              durationMs: speed,
              usage,
              outputPreview: JSON.stringify(output),
              artifacts: [],
              timestamp: nowIso(),
            });
            index += 1;
            step();
          },
          nodeType === "flow.delay" ? 4000 : speed,
        );
      };
      schedule(runId, step, 30);
    };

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
            manifestPath: "/workflow-vault/workflow-vault.vault.jsonc",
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
            return {
              id: `node:notes:${name}`,
              parentId: "node:notes:root",
              name,
              path: filePath,
              kind: "workflow",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
            };
          });
        return Promise.resolve({
          vaultId: "workflow-vault",
          nodes: [
            {
              id: "node:notes:root",
              parentId: null,
              name: "Notes",
              path: "/workflow-vault",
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
      createWorkflow(request: {
        readonly fileName: string;
        readonly parentDir?: string;
        readonly content?: string;
        readonly autoRenameOnCollision?: boolean;
      }) {
        calls.push(`createWorkflow:${request.fileName}`);
        const files = readFiles();
        const dir = request.parentDir ?? "/workflow-vault";
        const baseName = request.fileName.toLowerCase().endsWith(".kvflow")
          ? request.fileName
          : `${request.fileName}.kvflow`;
        let finalName = baseName;
        let seq = 1;
        while (
          request.autoRenameOnCollision !== false &&
          Object.prototype.hasOwnProperty.call(files, `${dir}/${finalName}`)
        ) {
          finalName = baseName.replace(/\.kvflow$/, ` ${seq}.kvflow`);
          seq += 1;
        }
        const filePath = `${dir}/${finalName}`;
        const content =
          request.content ??
          JSON.stringify({
            format: "kveria.workflow",
            schemaVersion: 1,
            engineVersion: 1,
            id: "workflow-created",
            name: finalName.replace(/\.kvflow$/i, ""),
            variables: [],
            runPolicy: {},
            nodes: [],
            edges: [],
          });
        files[filePath] = content;
        writeFiles(files);
        return Promise.resolve({
          vaultId: "workflow-vault",
          filePath,
          sourceRefId: "notes",
          relativePath: finalName,
        });
      },
      async readWorkflow(request: { readonly filePath: string }) {
        calls.push(`readWorkflow:${request.filePath}`);
        const files = readFiles();
        const content = files[request.filePath];
        if (content === undefined) {
          const error = new Error(
            `Workflow missing: ${request.filePath}`,
          ) as Error & { code: string };
          error.code = "FILE_NOT_FOUND";
          throw error;
        }
        return {
          vaultId: "workflow-vault",
          filePath: request.filePath,
          content,
          byteSize: new TextEncoder().encode(content).length,
          mtimeMs: Date.now(),
          sha256: await sha256Hex(content),
          readOnly: false,
          sourceRefId: "notes",
        };
      },
      async saveWorkflow(request: {
        readonly filePath: string;
        readonly content: string;
        readonly expectedSha256?: string;
      }) {
        calls.push(`saveWorkflow:${request.filePath}`);
        const files = readFiles();
        const existing = files[request.filePath];
        if (request.expectedSha256 !== undefined) {
          if (existing === undefined) {
            return {
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "file_missing",
              vaultId: "workflow-vault",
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
              vaultId: "workflow-vault",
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
          vaultId: "workflow-vault",
          filePath: request.filePath,
          byteSize: new TextEncoder().encode(request.content).length,
          sha256,
          reconciled: true,
        };
      },
      validateWorkflow(request: { readonly document: unknown }) {
        calls.push("validateWorkflow");
        return Promise.resolve({
          valid: true,
          errors: [],
          issues: [],
          migrations: [],
          warnings: [],
          migrated: false,
          document: request.document,
        });
      },
      createWorkflowDocument(request: { readonly document: unknown }) {
        return Promise.resolve({ document: request.document });
      },
      runWorkflow(request: {
        readonly document: Record<string, unknown>;
        readonly inputs?: Record<string, unknown>;
      }) {
        runSeq += 1;
        const runId = `run-${runSeq}`;
        const now = nowIso();
        const record: MockRunRecord = {
          runId,
          workflowId: toStringValue(request.document.id) || "workflow",
          workflowName: toStringValue(request.document.name) || "Workflow",
          documentSha256: "0".repeat(64),
          engineVersion: 1,
          status: "running",
          seed: 0,
          inputs: request.inputs ?? {},
          variables: request.inputs ?? {},
          policy: (request.document.runPolicy as Record<string, unknown>) ?? {},
          startedAt: now,
          updatedAt: now,
          finishedAt: null,
          durationMs: 0,
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            costUsd: 0,
          },
          error: null,
          output: null,
          nodeTraces: [],
          logs: [],
          checkpoint: null,
        };
        runs.set(runId, record);
        calls.push(`runWorkflow:${runId}`);
        emit({
          type: "run_started",
          runId,
          workflowId: record.workflowId,
          seed: 0,
          timestamp: now,
        });
        executeMockRun(runId, request.document, request.inputs ?? {});
        return Promise.resolve({
          runId,
          workflowId: record.workflowId,
          status: "running",
          startedAt: now,
          seed: 0,
        });
      },
      cancelWorkflowRun(request: { readonly runId: string }) {
        calls.push(`cancelWorkflowRun:${request.runId}`);
        const record = runs.get(request.runId);
        clearRunTimers(request.runId);
        if (record !== undefined) {
          record.status = "cancelled";
          record.error = { code: "CANCELLED", message: "Run cancelled" };
          record.finishedAt = nowIso();
          record.updatedAt = record.finishedAt;
          emit({
            type: "run_cancelled",
            runId: request.runId,
            workflowId: record.workflowId,
            durationMs: record.durationMs,
            usage: record.usage,
            error: record.error,
            timestamp: record.finishedAt,
          });
        }
        return Promise.resolve({
          runId: request.runId,
          cancelled: true,
          status: "cancelled",
        });
      },
      pauseWorkflowRun(request: { readonly runId: string }) {
        const record = runs.get(request.runId);
        if (record !== undefined) {
          record.status = "paused";
          emit({
            type: "run_paused",
            runId: request.runId,
            workflowId: record.workflowId,
            completedCount: record.nodeTraces.length,
            pendingCount: 1,
            timestamp: nowIso(),
          });
        }
        return Promise.resolve({
          runId: request.runId,
          paused: true,
          status: "paused",
        });
      },
      resumeWorkflowRun(request: {
        readonly runId: string;
        readonly fromFailedNode?: boolean;
      }) {
        calls.push(`resumeWorkflowRun:${request.runId}`);
        const record = runs.get(request.runId);
        if (record === undefined) {
          return Promise.resolve({
            runId: request.runId,
            workflowId: "workflow",
            status: "running",
            resumedFromFailedNode: request.fromFailedNode === true,
            startedAt: nowIso(),
          });
        }
        localStorage.setItem(FAIL_NEXT_KEY, "0");
        const files = readFiles();
        let document: Record<string, unknown> | null = null;
        for (const content of Object.values(files)) {
          try {
            const parsed = JSON.parse(content) as Record<string, unknown>;
            if (parsed.id === record.workflowId) {
              document = parsed;
              break;
            }
          } catch {
            // Ignore unrelated files.
          }
        }
        const failedTrace = [...record.nodeTraces]
          .reverse()
          .find((trace) => trace.status === "failed");
        const resumeNodeId =
          request.fromFailedNode === true && failedTrace !== undefined
            ? String(failedTrace.nodeId)
            : undefined;
        record.status = "running";
        record.finishedAt = null;
        record.error = null;
        const startedAt = nowIso();
        emit({
          type: "run_resumed",
          runId: request.runId,
          workflowId: record.workflowId,
          seed: 0,
          timestamp: startedAt,
        });
        if (document !== null) {
          executeMockRun(record.runId, document, record.inputs, resumeNodeId);
        } else {
          record.status = "completed";
          record.finishedAt = nowIso();
          emit({
            type: "run_completed",
            runId: record.runId,
            workflowId: record.workflowId,
            durationMs: 10,
            usage: record.usage,
            outputPreview: "ok",
            timestamp: record.finishedAt,
          });
        }
        return Promise.resolve({
          runId: request.runId,
          workflowId: record.workflowId,
          status: "running",
          resumedFromFailedNode: request.fromFailedNode === true,
          startedAt,
        });
      },
      getWorkflowRun(request: { readonly runId: string }) {
        return Promise.resolve({
          run: runs.get(request.runId) ?? null,
        });
      },
      listWorkflowRuns(request?: {
        readonly workflowId?: string;
        readonly limit?: number;
      }) {
        const all = [...runs.values()]
          .slice()
          .reverse()
          .filter(
            (run) =>
              request?.workflowId === undefined ||
              run.workflowId === request.workflowId,
          )
          .slice(0, request?.limit ?? 100);
        return Promise.resolve({ runs: all });
      },
      onWorkflowEvent(listener: (event: unknown) => void) {
        runListeners.add(listener);
        return () => runListeners.delete(listener);
      },
      onVaultExternalChange() {
        return () => undefined;
      },
      onPtyData() {
        return () => undefined;
      },
      onPtyExit() {
        return () => undefined;
      },
      onAgentEvent(listener: (event: Record<string, unknown>) => void) {
        agentListeners.add(listener);
        return () => {
          agentListeners.delete(listener);
        };
      },
      startAgentRun(request: Record<string, unknown>) {
        workflowAgentRunSeq += 1;
        const runId = `run-wf-${workflowAgentRunSeq}`;
        const sessionId =
          typeof request.sessionId === "string"
            ? request.sessionId
            : "sess-workflow-main";
        const now = "2026-12-19T09:00:00.000Z";
        const approvalId = `apr-workflow-${workflowAgentRunSeq}`;
        activeWorkflowAgentRun = { runId, sessionId, approvalId };
        const emitToolResult = (
          toolCallId: string,
          toolName: string,
          outputPreview: string,
        ): void => {
          emitAgentEvent({
            type: "tool_result",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCallId,
            toolName,
            status: "ok",
            outputPreview,
            durationMs: 4,
            timestamp: now,
          });
        };
        queueMicrotask(() => {
          emitAgentEvent({
            type: "turn_start",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            questionPreview: "Generate and run a Vault summary workflow",
            providerId: "builtin-local",
            model: "qwen2.5-coder",
            timestamp: now,
          });
          emitAgentEvent({
            type: "cost_estimate",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            costEstimate: {
              tier: "local-free",
              displayBadge: "$0.00 (Local / Intranet)",
              estimatedInputTokens: 120,
              estimatedOutputTokens: 512,
              estimatedMinUsd: 0,
              estimatedWorstCaseUsd: 0,
            },
            timestamp: now,
          });
          emitAgentEvent({
            type: "tool_call",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCall: {
              id: `tc-list-${workflowAgentRunSeq}`,
              name: "workflow_list",
              argumentsJson: "{}",
            },
            step: 1,
            timestamp: now,
          });
          emitToolResult(
            `tc-list-${workflowAgentRunSeq}`,
            "workflow_list",
            JSON.stringify({ ok: true, count: 1 }),
          );
          emitAgentEvent({
            type: "tool_call",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCall: {
              id: `tc-draft-${workflowAgentRunSeq}`,
              name: "workflow_draft",
              argumentsJson: JSON.stringify({
                description: "Summarize Vault notes",
                name: "Vault Summary",
              }),
            },
            step: 1,
            timestamp: now,
          });
          emitToolResult(
            `tc-draft-${workflowAgentRunSeq}`,
            "workflow_draft",
            JSON.stringify({
              ok: true,
              summary: { workflowId: "workflow-vault-summary", nodeCount: 5 },
            }),
          );
          emitAgentEvent({
            type: "tool_call",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCall: {
              id: `tc-run-${workflowAgentRunSeq}`,
              name: "workflow_run",
              argumentsJson: JSON.stringify({
                workflowId: "workflow-vault-summary",
                inputs: { topic: "Kveria" },
              }),
            },
            step: 2,
            timestamp: now,
          });
          emitAgentEvent({
            type: "approval_required",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            approval: {
              approvalId,
              turnId: 1,
              operationKind: "vault_write",
              capability: "vault:write",
              toolCallId: `tc-run-${workflowAgentRunSeq}`,
              toolName: "workflow_run",
              summary:
                'Run workflow "Vault Summary" (5 nodes; side-effect nodes: write:vault.write_note)',
              target: "vault-summary.kvflow",
              argumentsPreview: {
                workflowId: "workflow-vault-summary",
                inputs: { topic: "Kveria" },
              },
              preview: {
                summary: "Side effects · 2 capabilities",
                updated: 5,
              },
            },
            timestamp: now,
          });
        });
        return Promise.resolve({
          runId,
          sessionId,
          vaultId: "workflow-vault",
          status: "running",
          startedAt: now,
        });
      },
      resolveAgentApproval(request: {
        readonly runId: string;
        readonly approvalId: string;
        readonly decision: string;
      }) {
        workflowAgentApprovals.push(request);
        const active = activeWorkflowAgentRun;
        const now = "2026-12-19T09:00:02.000Z";
        if (active === null) {
          return Promise.resolve({ ...request, resolved: true });
        }
        const { runId, sessionId } = active;
        const emitToolResult = (
          toolCallId: string,
          toolName: string,
          status: "ok" | "denied",
          outputPreview: string,
        ): void => {
          emitAgentEvent({
            type: "tool_result",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCallId,
            toolName,
            status,
            outputPreview,
            durationMs: 6,
            timestamp: now,
          });
        };
        queueMicrotask(() => {
          if (request.decision === "deny") {
            emitToolResult(
              `tc-run-${workflowAgentRunSeq}`,
              "workflow_run",
              "denied",
              JSON.stringify({ ok: false, error: { code: "APPROVAL_DENIED" } }),
            );
            emitAgentEvent({
              type: "turn_end",
              runId,
              vaultId: "workflow-vault",
              sessionId,
              turnId: 1,
              answer: "Workflow execution denied.",
              degradedToL0Fts5: false,
              toolLoopSteps: 2,
              zone1Sha256: "e2e-workflow-sha",
              zone1CacheHit: true,
              timestamp: now,
            });
            return;
          }
          emitToolResult(
            `tc-run-${workflowAgentRunSeq}`,
            "workflow_run",
            "ok",
            JSON.stringify({
              ok: true,
              runId: "wfrun-e2e-1",
              status: "running",
            }),
          );
          emitAgentEvent({
            type: "tool_call",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCall: {
              id: `tc-status-${workflowAgentRunSeq}`,
              name: "workflow_get_run",
              argumentsJson: JSON.stringify({ runId: "wfrun-e2e-1" }),
            },
            step: 3,
            timestamp: now,
          });
          emitToolResult(
            `tc-status-${workflowAgentRunSeq}`,
            "workflow_get_run",
            "ok",
            JSON.stringify({
              ok: true,
              run: {
                runId: "wfrun-e2e-1",
                status: "running",
                traceSummary: { total: 2, succeeded: 1 },
              },
            }),
          );
          emitAgentEvent({
            type: "tool_call",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            toolCall: {
              id: `tc-cancel-${workflowAgentRunSeq}`,
              name: "workflow_cancel",
              argumentsJson: JSON.stringify({ runId: "wfrun-e2e-1" }),
            },
            step: 3,
            timestamp: now,
          });
          emitToolResult(
            `tc-cancel-${workflowAgentRunSeq}`,
            "workflow_cancel",
            "ok",
            JSON.stringify({
              ok: true,
              runId: "wfrun-e2e-1",
              cancelled: true,
              status: "cancelled",
            }),
          );
          emitAgentEvent({
            type: "turn_end",
            runId,
            vaultId: "workflow-vault",
            sessionId,
            turnId: 1,
            answer: "Workflow generated, approved, traced, and cancelled.",
            degradedToL0Fts5: false,
            toolLoopSteps: 3,
            zone1Sha256: "e2e-workflow-sha",
            zone1CacheHit: true,
            timestamp: now,
          });
        });
        return Promise.resolve({ ...request, resolved: true });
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
      createNote() {
        return Promise.resolve({
          vaultId: "workflow-vault",
          filePath: "/workflow-vault/Untitled.md",
          sourceRefId: "notes",
          relativePath: "Untitled.md",
        });
      },
    };

    const host = window as unknown as {
      kveria?: typeof bridge;
      __kveriaWorkflowCalls?: string[];
      __kveriaWorkflowFiles?: () => Record<string, string>;
      __kveriaWorkflowFailNext?: () => void;
      __kveriaWorkflowAgentApprovals?: ReadonlyArray<Record<string, unknown>>;
    };
    host.kveria = bridge;
    host.__kveriaWorkflowCalls = calls;
    host.__kveriaWorkflowFiles = readFiles;
    host.__kveriaWorkflowFailNext = () => {
      localStorage.setItem(FAIL_NEXT_KEY, "template");
    };
    host.__kveriaWorkflowAgentApprovals = workflowAgentApprovals;
  }, options);
}

async function dragBetween(
  page: Page,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  steps = 10,
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(50);
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * step) / steps,
      from.y + ((to.y - from.y) * step) / steps,
    );
    await page.waitForTimeout(15);
  }
  await page.waitForTimeout(50);
  await page.mouse.up();
}

async function connectHandles(
  page: Page,
  sourceTestId: string,
  targetTestId: string,
  expectedEdgeTestId: string,
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const source = page.getByTestId(sourceTestId);
    const target = page.getByTestId(targetTestId);
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    await source.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    const sourceBox = await source.boundingBox();
    const targetBox = await target.boundingBox();
    if (sourceBox === null || targetBox === null) {
      throw new Error("Expected handle bounding boxes");
    }
    await dragBetween(
      page,
      {
        x: sourceBox.x + sourceBox.width / 2,
        y: sourceBox.y + sourceBox.height / 2,
      },
      {
        x: targetBox.x + targetBox.width / 2,
        y: targetBox.y + targetBox.height / 2,
      },
      12,
    );
    try {
      await expect(page.getByTestId(expectedEdgeTestId)).toBeVisible({
        timeout: 1500,
      });
      return;
    } catch (error: unknown) {
      if (attempt === 3) {
        const boxes = await page.evaluate(() => ({
          scrollX: window.scrollX,
          scrollY: window.scrollY,
          edges: Array.from(
            document.querySelectorAll('[data-testid^="kveria-workflow-edge-"]'),
          ).map((element) => element.getAttribute("data-testid")),
          flowRect:
            document
              .querySelector('[data-testid="kveria-workflow-flow"]')
              ?.getBoundingClientRect()
              .toJSON() ?? null,
        }));
        throw new Error(
          `Failed to connect ${sourceTestId} -> ${targetTestId}: ${JSON.stringify(
            {
              sourceBox,
              targetBox,
              ...boxes,
            },
          )}`,
          { cause: error },
        );
      }
    }
  }
}

test.describe("React Flow Workflow Authoring E2E", () => {
  test.setTimeout(180_000);

  test("exposes Canvas motion generation and rendering nodes in the workflow palette", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installWorkflowBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Workflow Vault");
    await page.getByTestId("kveria-toggle-sidebar").click();
    await page.getByTestId("kveria-ribbon-workflow").click();
    const panel = page.getByTestId("kveria-workflow-panel");
    await expect(panel).toBeVisible();
    const generateButton = panel.getByTestId(
      "kveria-workflow-palette-canvas.generate_nodes",
    );
    const renderButton = panel.getByTestId(
      "kveria-workflow-palette-canvas.render_motion",
    );
    await expect(generateButton).toBeVisible();
    await expect(renderButton).toBeVisible();
    await generateButton.click();
    await expect(
      page.getByTestId("kveria-workflow-node-canvas-generate-nodes-1"),
    ).toBeVisible();
    await renderButton.click();
    await expect(
      page.getByTestId("kveria-workflow-node-canvas-render-motion-1"),
    ).toBeVisible();
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("creates, edits, saves, reopens .kvflow, connects typed ports, runs, inspects traces, cancels/retries, imports DSL, and loads templates with zero CSP/console errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installWorkflowBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Workflow Vault");

    // Close sidebar for a wider authoring canvas, then create a workflow via ribbon.
    await page.getByTestId("kveria-toggle-sidebar").click();
    await page.getByTestId("kveria-ribbon-workflow").click();
    const panel = page.getByTestId("kveria-workflow-panel");
    await expect(panel).toBeVisible();
    await expect(
      panel.getByTestId("kveria-workflow-palette-start"),
    ).toBeVisible();

    // Add start -> data.template -> end from the grouped palette.
    await panel.getByTestId("kveria-workflow-palette-start").click();
    await expect(
      page.getByTestId("kveria-workflow-node-start-1"),
    ).toBeVisible();
    // Edit start JSON value via schema-driven inspector.
    const startValue = page.getByTestId("kveria-workflow-config-start-1-value");
    await expect(startValue).toBeVisible();
    await startValue.fill('"Kveria"');
    await startValue.blur();

    await panel.getByTestId("kveria-workflow-palette-data.template").click();
    await expect(
      page.getByTestId("kveria-workflow-node-data-template-1"),
    ).toBeVisible();
    const templateField = page.getByTestId(
      "kveria-workflow-config-data-template-1-template",
    );
    await expect(templateField).toBeVisible();
    await templateField.fill("Hello {{input}} from {{variable1}}");
    await templateField.blur();

    await panel.getByTestId("kveria-workflow-palette-end").click();
    await expect(page.getByTestId("kveria-workflow-node-end-1")).toBeVisible();

    // Fit view so all nodes and handles are within the viewport.
    await panel.getByTestId("kveria-workflow-fit-view").click();
    await expect(
      page.getByTestId("kveria-workflow-handle-end-1-input-in"),
    ).toBeVisible();
    await page.waitForTimeout(500);

    // Connect typed ports with React Flow handles.
    await connectHandles(
      page,
      "kveria-workflow-handle-start-1-output-out",
      "kveria-workflow-handle-data-template-1-input-in",
      "kveria-workflow-edge-edge-1",
    );
    await expect(page.getByTestId("kveria-workflow-edge-edge-1")).toContainText(
      "Data edge",
    );
    await connectHandles(
      page,
      "kveria-workflow-handle-data-template-1-output-out",
      "kveria-workflow-handle-end-1-input-in",
      "kveria-workflow-edge-edge-2",
    );
    await expect(page.getByTestId("kveria-workflow-edge-edge-2")).toContainText(
      "Data edge",
    );
    await expect(
      panel.getByTestId("kveria-workflow-validation-summary"),
    ).toContainText("Workflow document is valid.");

    // Variables: add a variable, edit default, then use it as a run input.
    await panel.getByTestId("kveria-workflow-tab-variables").click();
    await panel.getByTestId("kveria-workflow-add-variable").click();
    await expect(
      panel.getByTestId("kveria-workflow-variable-variable1"),
    ).toBeVisible();
    const defaultInput = panel.getByTestId(
      "kveria-workflow-variable-default-variable1",
    );
    await defaultInput.fill("world");
    await defaultInput.blur();
    await expect(
      panel.getByTestId("kveria-workflow-run-input-variable1"),
    ).toHaveValue("world");

    // Undo/redo via toolbar and keyboard shortcut.
    await panel.getByTestId("kveria-workflow-undo").click();
    await expect(
      panel.getByTestId("kveria-workflow-variable-default-variable1"),
    ).not.toHaveValue("world");
    await panel.getByTestId("kveria-workflow-redo").click();
    await expect(
      panel.getByTestId("kveria-workflow-variable-default-variable1"),
    ).toHaveValue("world");

    // Save through toolbar and verify canonical persisted JSON.
    await panel.getByTestId("kveria-workflow-save").click();
    await expect
      .poll(async () => {
        return page.evaluate(() => {
          const files = (
            window as unknown as {
              __kveriaWorkflowFiles?: () => Record<string, string>;
            }
          ).__kveriaWorkflowFiles?.();
          return files?.["/workflow-vault/Untitled.kvflow"] ?? "";
        });
      })
      .toContain('"type": "data.template"');

    // Reopen via reload + Explorer row.
    await page.reload();
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Workflow Vault");
    await page
      .getByTestId("kveria-explorer-row-node:notes:Untitled.kvflow")
      .click();
    const reopened = page.getByTestId("kveria-workflow-panel");
    await expect(reopened).toBeVisible();
    await page.getByTestId("kveria-toggle-sidebar").click();
    await reopened.getByTestId("kveria-workflow-fit-view").click();
    await page.waitForTimeout(120);
    await expect(
      page.getByTestId("kveria-workflow-node-start-1"),
    ).toBeVisible();
    await expect(page.getByTestId("kveria-workflow-edge-edge-1")).toContainText(
      "Data edge",
    );
    await expect(page.getByTestId("kveria-workflow-edge-edge-2")).toContainText(
      "Data edge",
    );

    // Run and cancel a long-delay workflow quickly.
    await page.evaluate(() => {
      const failNext = (
        window as unknown as { __kveriaWorkflowFailNext?: () => void }
      ).__kveriaWorkflowFailNext;
      failNext?.();
    });
    await reopened.getByTestId("kveria-workflow-tab-variables").click();
    const runInput = reopened.getByTestId(
      "kveria-workflow-run-input-variable1",
    );
    await expect(runInput).toHaveValue("world");
    await reopened.getByTestId("kveria-workflow-run").click();
    await expect(
      reopened.getByTestId("kveria-workflow-trace-panel"),
    ).toBeVisible();
    // Wait for failed run (mock fails the first template node), then retry from inspector.
    await expect(
      reopened.locator(
        '[data-testid^="kveria-workflow-trace-data-template-1-"][data-trace-status="failed"]',
      ),
    ).toBeVisible();
    await expect(
      reopened.getByTestId("kveria-workflow-trace-error-data-template-1"),
    ).toBeVisible();

    // Select the failed template node and retry it.
    await page.getByTestId("kveria-workflow-node-data-template-1").click();
    await reopened.getByTestId("kveria-workflow-tab-node").click();
    const retryButton = reopened.getByTestId("kveria-workflow-node-retry");
    await expect(retryButton).toBeEnabled();
    await retryButton.click();
    await reopened.getByTestId("kveria-workflow-tab-trace").click();
    await expect(
      reopened.locator(
        '[data-testid^="kveria-workflow-trace-end-1-"][data-trace-status="succeeded"]',
      ),
    ).toBeVisible();
    await expect(
      reopened.getByTestId("kveria-workflow-run-output"),
    ).toContainText("Hello Kveria from world");

    // Start another run and cancel it immediately.
    await reopened.getByTestId("kveria-workflow-run").click();
    const cancelButton = reopened.getByTestId("kveria-workflow-cancel");
    await expect(cancelButton).toBeVisible();
    await cancelButton.click();
    await expect(
      reopened.getByTestId("kveria-workflow-run-detail-run-2"),
    ).toContainText("Cancelled");

    // DSL preview + compile/import with explicit errors first.
    await reopened.getByTestId("kveria-workflow-tab-dsl").click();
    const dslInput = reopened.getByTestId("kveria-workflow-dsl-input");
    await dslInput.fill(
      "kvflow: 1\nid: broken\nname: Broken\nnodes:\n  - id: bad\n    type: missing.type\n",
    );
    await reopened.getByTestId("kveria-workflow-dsl-preview").click();
    await expect(
      reopened.getByTestId("kveria-workflow-dsl-errors"),
    ).toContainText("DSL_VALIDATION_ERROR");
    await dslInput.fill(`\`\`\`kvflow
kvflow: 1
id: dsl-e2e
name: DSL E2E
nodes:
  - id: dsl-start
    type: start
    config:
      value: Imported
    next: [dsl-template]
  - id: dsl-template
    type: data.template
    config:
      template: "Hello {{input}}"
    next: [dsl-end]
  - id: dsl-end
    type: end
\`\`\``);
    await reopened.getByTestId("kveria-workflow-dsl-preview").click();
    await expect(
      reopened.getByTestId("kveria-workflow-dsl-preview-result"),
    ).toContainText('"format": "kveria.workflow"');
    await reopened.getByTestId("kveria-workflow-dsl-import").click();
    await expect(
      reopened.getByTestId("kveria-workflow-dsl-success"),
    ).toContainText("Compiled to canonical .kvflow.");
    await expect(
      page.getByTestId("kveria-workflow-node-dsl-start"),
    ).toBeVisible();
    await expect(
      page.getByTestId("kveria-workflow-node-dsl-template"),
    ).toBeVisible();

    // Load a bundled starter template from the gallery.
    await reopened.getByTestId("kveria-workflow-templates-button").click();
    await expect(
      reopened.getByTestId("kveria-workflow-template-gallery"),
    ).toBeVisible();
    await reopened
      .getByTestId("kveria-workflow-template-research-brief")
      .click();
    await expect(
      reopened.getByTestId("kveria-workflow-template-gallery"),
    ).toHaveCount(0);
    await expect(page.getByTestId("kveria-workflow-node-report")).toBeVisible();

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Agent workflow tools show inline approval, run/trace/cancel results, and zero CSP/console errors", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installWorkflowBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Workflow Vault");

    await page.getByTestId("kveria-ribbon-palette").click();
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Switch to Agent Multiplexer");
    await expect(palette).toContainText("Switch to Agent Multiplexer");
    await page.keyboard.press("Enter");
    await expect(palette).not.toBeVisible();

    const agentPanel = page.getByTestId("kveria-agents-panel").first();
    await expect(agentPanel).toBeVisible();
    const composer = agentPanel.getByTestId("kveria-agent-composer-input");
    await composer.fill("Generate and run a Vault summary workflow");
    await agentPanel.getByTestId("kveria-agent-send-button").click();

    const approval = agentPanel.getByTestId(
      "kveria-agent-approval-apr-workflow-1",
    );
    await expect(approval).toBeVisible();
    await expect(approval).toContainText("Vault Summary");
    await expect(
      approval.getByTestId("kveria-agent-approval-preview-apr-workflow-1"),
    ).toContainText("Side effects");
    await approval
      .getByTestId("kveria-agent-approval-approve-once-apr-workflow-1")
      .click();

    await expect(
      agentPanel.getByTestId("kveria-agent-tool-call-tc-list-1"),
    ).toContainText("workflow_list");
    await expect(
      agentPanel.getByTestId("kveria-agent-tool-call-tc-draft-1"),
    ).toContainText("workflow_draft");
    await expect(
      agentPanel.getByTestId("kveria-agent-tool-call-tc-run-1"),
    ).toContainText("workflow_run");
    await expect(
      agentPanel.getByTestId("kveria-agent-tool-call-tc-status-1"),
    ).toContainText("workflow_get_run");
    await expect(
      agentPanel.getByTestId("kveria-agent-tool-call-tc-cancel-1"),
    ).toContainText("workflow_cancel");
    await expect(
      agentPanel.getByTestId("kveria-agent-msg-assistant").last(),
    ).toContainText("Workflow generated, approved, traced, and cancelled.");
    const approvals = await page.evaluate(() => {
      const win = window as unknown as {
        readonly __kveriaWorkflowAgentApprovals?: ReadonlyArray<{
          readonly decision?: string;
        }>;
      };
      return win.__kveriaWorkflowAgentApprovals ?? [];
    });
    expect(approvals.some((entry) => entry.decision === "approve_once")).toBe(
      true,
    );
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
