import { WorkflowError } from "./errors.ts";
import { canonicalWorkflowJson, isPlainWorkflowRecord } from "./json.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import type {
  WorkflowDocument,
  WorkflowEdge,
  WorkflowEdgeKind,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNode,
  WorkflowNodeCachePolicy,
  WorkflowPosition,
  WorkflowRunPolicy,
  WorkflowVariable,
} from "./types.ts";

/** Patch accepted by `node/update` workflow history commands. */
export interface WorkflowNodeUpdatePatch {
  readonly config?: WorkflowJsonObject;
  readonly label?: string | null;
  readonly disabled?: boolean;
  readonly position?: WorkflowPosition;
  readonly timeoutMs?: number | null;
  readonly maxAttempts?: number | null;
  readonly retryBackoffMs?: number | null;
  readonly cache?: boolean | WorkflowNodeCachePolicy | null;
}

/** Patch accepted by `edge/update` workflow history commands. */
export interface WorkflowEdgeUpdatePatch {
  readonly kind?: WorkflowEdgeKind;
  readonly sourcePort?: string;
  readonly targetPort?: string;
  readonly label?: string | null;
}

/** Patch accepted by `variable/update` workflow history commands. */
export interface WorkflowVariableUpdatePatch {
  readonly type?: WorkflowVariable["type"];
  readonly required?: boolean;
  readonly defaultValue?: WorkflowJsonValue;
  readonly description?: string | null;
  readonly label?: string | null;
  readonly validation?: WorkflowVariable["validation"] | null;
}

/** Patch accepted by `document/update` workflow history commands. */
export interface WorkflowDocumentUpdatePatch {
  readonly name?: string;
  readonly description?: string | null;
}

/** Deterministic node move entry. */
export interface WorkflowNodeMove {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** Union of deterministic undoable `.kvflow` document commands. */
export type WorkflowCommand =
  | {
      readonly type: "document/update";
      readonly patch: WorkflowDocumentUpdatePatch;
    }
  | { readonly type: "document/replace"; readonly document: WorkflowDocument }
  | { readonly type: "node/add"; readonly node: WorkflowNode }
  | {
      readonly type: "node/update";
      readonly id: string;
      readonly patch: WorkflowNodeUpdatePatch;
    }
  | { readonly type: "node/move"; readonly moves: readonly WorkflowNodeMove[] }
  | { readonly type: "node/delete"; readonly ids: readonly string[] }
  | { readonly type: "edge/add"; readonly edge: WorkflowEdge }
  | {
      readonly type: "edge/update";
      readonly id: string;
      readonly patch: WorkflowEdgeUpdatePatch;
    }
  | { readonly type: "edge/delete"; readonly ids: readonly string[] }
  | { readonly type: "variable/add"; readonly variable: WorkflowVariable }
  | {
      readonly type: "variable/update";
      readonly name: string;
      readonly patch: WorkflowVariableUpdatePatch;
    }
  | { readonly type: "variable/delete"; readonly name: string }
  | {
      readonly type: "runPolicy/update";
      readonly patch: Partial<WorkflowRunPolicy>;
    }
  | {
      readonly type: "batch";
      readonly label?: string;
      readonly commands: readonly WorkflowCommand[];
    };

/** One structural change between two workflow documents. */
export interface WorkflowDocumentChange {
  readonly kind: "node" | "edge" | "variable" | "runPolicy" | "document";
  readonly id: string;
  readonly action: "added" | "removed" | "updated";
}

/** Deterministic snapshot diff between two workflow documents. */
export interface WorkflowDocumentDiff {
  readonly beforeSnapshot: string;
  readonly afterSnapshot: string;
  readonly changes: readonly WorkflowDocumentChange[];
  readonly unchanged: boolean;
}

/** Stored undo/redo history entry containing canonical command and snapshots. */
export interface WorkflowHistoryEntry {
  readonly label: string;
  readonly command: WorkflowCommand;
  readonly beforeDocument: WorkflowDocument;
  readonly afterDocument: WorkflowDocument;
  readonly beforeSnapshot: string;
  readonly afterSnapshot: string;
  readonly diff: WorkflowDocumentDiff;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function cloneDocument(document: WorkflowDocument): WorkflowDocument {
  return cloneJson(document);
}

function stableJson(value: unknown): string {
  return canonicalWorkflowJson(cloneJson(value) as WorkflowJsonValue);
}

/**
 * Computes a deterministic compact snapshot for a workflow document.
 *
 * Complexity: Time `O(S log S)` over serialized structure `S`, Space `O(S)`.
 *
 * @param document Workflow document.
 * @returns Canonical JSON snapshot string.
 */
export function snapshotWorkflowDocument(document: WorkflowDocument): string {
  return stableJson(document);
}

function diffById<T extends { readonly id?: string; readonly name?: string }>(
  kind: WorkflowDocumentChange["kind"],
  before: readonly T[],
  after: readonly T[],
  getId: (item: T, index: number) => string,
  out: WorkflowDocumentChange[],
): void {
  const beforeMap = new Map<string, T>();
  const afterMap = new Map<string, T>();
  before.forEach((item, index) => beforeMap.set(getId(item, index), item));
  after.forEach((item, index) => afterMap.set(getId(item, index), item));
  for (const [id, beforeItem] of beforeMap) {
    const afterItem = afterMap.get(id);
    if (afterItem === undefined) {
      out.push({ kind, id, action: "removed" });
    } else if (stableJson(beforeItem) !== stableJson(afterItem)) {
      out.push({ kind, id, action: "updated" });
    }
  }
  for (const id of afterMap.keys()) {
    if (!beforeMap.has(id)) {
      out.push({ kind, id, action: "added" });
    }
  }
  out.sort((left, right) =>
    left.kind === right.kind
      ? left.id < right.id
        ? -1
        : left.id > right.id
          ? 1
          : 0
      : left.kind < right.kind
        ? -1
        : 1,
  );
  void kind;
}

/**
 * Computes deterministic structural changes between two workflow documents.
 *
 * Complexity: Time `O(S)` over serialized document size `S`, Space `O(S)`.
 *
 * @param before Previous workflow document.
 * @param after Next workflow document.
 * @returns Snapshot and change list.
 */
export function diffWorkflowDocuments(
  before: WorkflowDocument,
  after: WorkflowDocument,
): WorkflowDocumentDiff {
  const beforeSnapshot = snapshotWorkflowDocument(before);
  const afterSnapshot = snapshotWorkflowDocument(after);
  if (beforeSnapshot === afterSnapshot) {
    return {
      beforeSnapshot,
      afterSnapshot,
      changes: [],
      unchanged: true,
    };
  }
  const changes: WorkflowDocumentChange[] = [];
  diffById("node", before.nodes, after.nodes, (item) => item.id, changes);
  diffById("edge", before.edges, after.edges, (item) => item.id, changes);
  diffById(
    "variable",
    before.variables,
    after.variables,
    (item) => item.name,
    changes,
  );
  if (stableJson(before.runPolicy) !== stableJson(after.runPolicy)) {
    changes.push({ kind: "runPolicy", id: "runPolicy", action: "updated" });
  }
  if (
    before.name !== after.name ||
    before.description !== after.description ||
    before.id !== after.id
  ) {
    changes.push({ kind: "document", id: after.id, action: "updated" });
  }
  return {
    beforeSnapshot,
    afterSnapshot,
    changes,
    unchanged: false,
  };
}

function invalidCommand(message: string): WorkflowError {
  return new WorkflowError("INVALID_CONFIG", message);
}

function assertFiniteCoordinate(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalidCommand(`${field} must be a finite number.`);
  }
  if (Math.abs(value) > WORKFLOW_LIMITS.maxCoordinate) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `${field} exceeds coordinate limit ${WORKFLOW_LIMITS.maxCoordinate}.`,
    );
  }
  return value;
}

function assertSafeId(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > WORKFLOW_LIMITS.maxIdLength ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
  ) {
    throw new WorkflowError(
      "INVALID_ID",
      `${field} must be a valid identifier.`,
    );
  }
  return value;
}

function sanitizePosition(
  position: WorkflowPosition,
  field: string,
): WorkflowPosition {
  return {
    x: assertFiniteCoordinate(position.x, `${field}.x`),
    y: assertFiniteCoordinate(position.y, `${field}.y`),
  };
}

function cloneNode(raw: WorkflowNode): WorkflowNode {
  const id = assertSafeId(raw.id, "node.id");
  if (typeof raw.type !== "string" || raw.type.trim().length === 0) {
    throw invalidCommand("node.type must be a non-empty string.");
  }
  if (!Number.isInteger(raw.typeVersion) || raw.typeVersion < 1) {
    throw invalidCommand("node.typeVersion must be a positive integer.");
  }
  if (!isPlainWorkflowRecord(raw.config)) {
    throw invalidCommand("node.config must be a plain object.");
  }
  return {
    ...cloneJson(raw),
    id,
    position: sanitizePosition(raw.position, "node.position"),
  };
}

function cloneEdge(raw: WorkflowEdge): WorkflowEdge {
  const id = assertSafeId(raw.id, "edge.id");
  if (
    raw.kind !== "data" &&
    raw.kind !== "control" &&
    raw.kind !== "approval"
  ) {
    throw invalidCommand("edge.kind must be data, control, or approval.");
  }
  return {
    ...cloneJson(raw),
    id,
    source: assertSafeId(raw.source, "edge.source"),
    target: assertSafeId(raw.target, "edge.target"),
    sourcePort: assertSafeId(raw.sourcePort, "edge.sourcePort"),
    targetPort: assertSafeId(raw.targetPort, "edge.targetPort"),
  };
}

function cloneVariable(raw: WorkflowVariable): WorkflowVariable {
  const name = assertSafeId(raw.name, "variable.name");
  if (
    raw.type !== "string" &&
    raw.type !== "number" &&
    raw.type !== "boolean" &&
    raw.type !== "json"
  ) {
    throw invalidCommand("variable.type is unsupported.");
  }
  return { ...cloneJson(raw), name };
}

function applySingleCommand(
  document: WorkflowDocument,
  command: WorkflowCommand,
): WorkflowDocument {
  switch (command.type) {
    case "document/update": {
      if (
        command.patch.name !== undefined &&
        (typeof command.patch.name !== "string" ||
          command.patch.name.trim().length === 0)
      ) {
        throw invalidCommand("document.name must be a non-empty string.");
      }
      if (
        command.patch.description !== undefined &&
        command.patch.description !== null &&
        typeof command.patch.description !== "string"
      ) {
        throw invalidCommand("document.description must be a string or null.");
      }
      const next: WorkflowDocument = {
        ...document,
        ...(command.patch.name !== undefined
          ? { name: command.patch.name }
          : {}),
        ...(command.patch.description === null
          ? { description: undefined }
          : command.patch.description !== undefined
            ? { description: command.patch.description }
            : {}),
      };
      return cloneDocument(next);
    }
    case "document/replace":
      return cloneDocument(command.document);
    case "node/add": {
      const node = cloneNode(command.node);
      if (document.nodes.some((item) => item.id === node.id)) {
        throw new WorkflowError(
          "DUPLICATE_ID",
          `duplicate node id "${node.id}".`,
        );
      }
      if (document.nodes.length >= WORKFLOW_LIMITS.maxNodes) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          `node count must not exceed ${WORKFLOW_LIMITS.maxNodes}.`,
        );
      }
      return cloneDocument({ ...document, nodes: [...document.nodes, node] });
    }
    case "node/update": {
      const id = assertSafeId(command.id, "node.id");
      let found = false;
      const nodes = document.nodes.map((node) => {
        if (node.id !== id) {
          return node;
        }
        found = true;
        const patch = command.patch;
        const next: WorkflowNode = {
          ...node,
          ...(patch.config !== undefined
            ? { config: cloneJson(patch.config) }
            : {}),
          ...(patch.label === null
            ? { label: undefined }
            : patch.label !== undefined
              ? { label: patch.label }
              : {}),
          ...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
          ...(patch.position !== undefined
            ? { position: sanitizePosition(patch.position, "node.position") }
            : {}),
          ...(patch.timeoutMs === null
            ? { timeoutMs: undefined }
            : patch.timeoutMs !== undefined
              ? { timeoutMs: patch.timeoutMs }
              : {}),
          ...(patch.maxAttempts === null
            ? { maxAttempts: undefined }
            : patch.maxAttempts !== undefined
              ? { maxAttempts: patch.maxAttempts }
              : {}),
          ...(patch.retryBackoffMs === null
            ? { retryBackoffMs: undefined }
            : patch.retryBackoffMs !== undefined
              ? { retryBackoffMs: patch.retryBackoffMs }
              : {}),
          ...(patch.cache === null
            ? { cache: undefined }
            : patch.cache !== undefined
              ? { cache: patch.cache }
              : {}),
        };
        return cloneJson(next);
      });
      if (!found) {
        throw new WorkflowError(
          "MISSING_REFERENCE",
          `node "${id}" does not exist.`,
        );
      }
      return cloneDocument({ ...document, nodes });
    }
    case "node/move": {
      const moveById = new Map(
        command.moves.map((move) => [
          assertSafeId(move.id, "move.id"),
          {
            x: assertFiniteCoordinate(move.x, "move.x"),
            y: assertFiniteCoordinate(move.y, "move.y"),
          },
        ]),
      );
      let found = false;
      const nodes = document.nodes.map((node) => {
        const move = moveById.get(node.id);
        if (move === undefined) {
          return node;
        }
        found = true;
        return { ...node, position: move };
      });
      if (!found && command.moves.length > 0) {
        throw new WorkflowError(
          "MISSING_REFERENCE",
          "no moved node ids reference existing nodes.",
        );
      }
      return cloneDocument({ ...document, nodes });
    }
    case "node/delete": {
      const removeIds = new Set(
        command.ids.map((id) => assertSafeId(id, "node.id")),
      );
      const nodes = document.nodes.filter((node) => !removeIds.has(node.id));
      const edges = document.edges.filter(
        (edge) => !removeIds.has(edge.source) && !removeIds.has(edge.target),
      );
      return cloneDocument({ ...document, nodes, edges });
    }
    case "edge/add": {
      const edge = cloneEdge(command.edge);
      if (document.edges.some((item) => item.id === edge.id)) {
        throw new WorkflowError(
          "DUPLICATE_ID",
          `duplicate edge id "${edge.id}".`,
        );
      }
      if (
        document.edges.some(
          (item) =>
            item.kind === edge.kind &&
            item.source === edge.source &&
            item.sourcePort === edge.sourcePort &&
            item.target === edge.target &&
            item.targetPort === edge.targetPort,
        )
      ) {
        throw new WorkflowError(
          "DUPLICATE_EDGE",
          `duplicate edge from "${edge.source}.${edge.sourcePort}" to "${edge.target}.${edge.targetPort}".`,
        );
      }
      if (
        !document.nodes.some((node) => node.id === edge.source) ||
        !document.nodes.some((node) => node.id === edge.target)
      ) {
        throw new WorkflowError(
          "MISSING_REFERENCE",
          "edge references a missing source or target node.",
        );
      }
      if (document.edges.length >= WORKFLOW_LIMITS.maxEdges) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          `edge count must not exceed ${WORKFLOW_LIMITS.maxEdges}.`,
        );
      }
      return cloneDocument({ ...document, edges: [...document.edges, edge] });
    }
    case "edge/update": {
      const id = assertSafeId(command.id, "edge.id");
      let found = false;
      const edges = document.edges.map((edge) => {
        if (edge.id !== id) {
          return edge;
        }
        found = true;
        const next: WorkflowEdge = {
          ...edge,
          ...(command.patch.kind !== undefined
            ? { kind: command.patch.kind }
            : {}),
          ...(command.patch.sourcePort !== undefined
            ? {
                sourcePort: assertSafeId(
                  command.patch.sourcePort,
                  "edge.sourcePort",
                ),
              }
            : {}),
          ...(command.patch.targetPort !== undefined
            ? {
                targetPort: assertSafeId(
                  command.patch.targetPort,
                  "edge.targetPort",
                ),
              }
            : {}),
          ...(command.patch.label === null
            ? { label: undefined }
            : command.patch.label !== undefined
              ? { label: command.patch.label }
              : {}),
        };
        return next;
      });
      if (!found) {
        throw new WorkflowError(
          "MISSING_REFERENCE",
          `edge "${id}" does not exist.`,
        );
      }
      return cloneDocument({ ...document, edges });
    }
    case "edge/delete": {
      const removeIds = new Set(
        command.ids.map((id) => assertSafeId(id, "edge.id")),
      );
      return cloneDocument({
        ...document,
        edges: document.edges.filter((edge) => !removeIds.has(edge.id)),
      });
    }
    case "variable/add": {
      const variable = cloneVariable(command.variable);
      if (document.variables.some((item) => item.name === variable.name)) {
        throw new WorkflowError(
          "DUPLICATE_ID",
          `duplicate variable name "${variable.name}".`,
        );
      }
      if (document.variables.length >= WORKFLOW_LIMITS.maxVariables) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          `variable count must not exceed ${WORKFLOW_LIMITS.maxVariables}.`,
        );
      }
      return cloneDocument({
        ...document,
        variables: [...document.variables, variable],
      });
    }
    case "variable/update": {
      const name = assertSafeId(command.name, "variable.name");
      let found = false;
      const variables = document.variables.map((variable) => {
        if (variable.name !== name) {
          return variable;
        }
        found = true;
        const next: WorkflowVariable = {
          ...variable,
          ...(command.patch.type !== undefined
            ? { type: command.patch.type }
            : {}),
          ...(command.patch.required !== undefined
            ? { required: command.patch.required }
            : {}),
          ...(command.patch.defaultValue !== undefined
            ? { defaultValue: cloneJson(command.patch.defaultValue) }
            : {}),
          ...(command.patch.description === null
            ? { description: undefined }
            : command.patch.description !== undefined
              ? { description: command.patch.description }
              : {}),
          ...(command.patch.label === null
            ? { label: undefined }
            : command.patch.label !== undefined
              ? { label: command.patch.label }
              : {}),
          ...(command.patch.validation === null
            ? { validation: undefined }
            : command.patch.validation !== undefined
              ? { validation: cloneJson(command.patch.validation) }
              : {}),
        };
        return next;
      });
      if (!found) {
        throw new WorkflowError(
          "MISSING_REFERENCE",
          `variable "${name}" does not exist.`,
        );
      }
      return cloneDocument({ ...document, variables });
    }
    case "variable/delete": {
      const name = assertSafeId(command.name, "variable.name");
      return cloneDocument({
        ...document,
        variables: document.variables.filter((item) => item.name !== name),
      });
    }
    case "runPolicy/update":
      return cloneDocument({
        ...document,
        runPolicy: { ...document.runPolicy, ...cloneJson(command.patch) },
      });
    case "batch": {
      let current = document;
      for (const child of command.commands) {
        current = applyWorkflowCommand(current, child);
      }
      return current;
    }
  }
}

/**
 * Applies one deterministic workflow command and returns a new immutable
 * document. The input document is never mutated.
 *
 * Complexity: Time `O(S)` in document size, Space `O(S)`.
 *
 * @param document Current workflow document.
 * @param command Command to apply.
 * @returns Next workflow document.
 * @throws {WorkflowError} When a command references missing artifacts or limits.
 */
export function applyWorkflowCommand(
  document: WorkflowDocument,
  command: WorkflowCommand,
): WorkflowDocument {
  if (!isPlainWorkflowRecord(command) || typeof command.type !== "string") {
    throw invalidCommand("Workflow command must be an object with type.");
  }
  return applySingleCommand(document, command);
}

/** Options accepted by {@link WorkflowHistory}. */
export interface WorkflowHistoryOptions {
  readonly maxEntries?: number;
}

/** Bounded canonical undo/redo command history for workflow authoring. */
export class WorkflowHistory {
  private document: WorkflowDocument;
  private readonly maxEntries: number;
  private readonly past: WorkflowHistoryEntry[] = [];
  private readonly future: WorkflowHistoryEntry[] = [];

  /**
   * Creates a history stack from an initial document.
   *
   * @param initialDocument Current validated workflow document.
   * @param options Optional bounded history size.
   */
  constructor(
    initialDocument: WorkflowDocument,
    options: WorkflowHistoryOptions = {},
  ) {
    this.document = cloneDocument(initialDocument);
    this.maxEntries = Math.max(1, options.maxEntries ?? 100);
  }

  /**
   * Returns the current workflow document snapshot.
   *
   * @returns Current document.
   */
  getDocument(): WorkflowDocument {
    return this.document;
  }

  /**
   * Executes a command, appends its diff entry, and clears redo history.
   *
   * Complexity: Time `O(S)` over document size `S`, Space `O(S)`.
   *
   * @param command Deterministic workflow command.
   * @param label Optional human-readable label.
   * @returns Next workflow document.
   */
  execute(command: WorkflowCommand, label?: string): WorkflowDocument {
    const before = this.document;
    const after = applyWorkflowCommand(before, command);
    const diff = diffWorkflowDocuments(before, after);
    if (diff.unchanged) {
      this.document = after;
      return this.document;
    }
    const resolvedLabel =
      label ??
      (command.type === "batch" && command.label !== undefined
        ? command.label
        : command.type);
    this.past.push({
      label: resolvedLabel,
      command,
      beforeDocument: before,
      afterDocument: after,
      beforeSnapshot: diff.beforeSnapshot,
      afterSnapshot: diff.afterSnapshot,
      diff,
    });
    while (this.past.length > this.maxEntries) {
      this.past.shift();
    }
    this.future.length = 0;
    this.document = after;
    return this.document;
  }

  /**
   * Reverts the most recent history entry.
   *
   * @returns Previous document, or `null` when no undo entry exists.
   */
  undo(): WorkflowDocument | null {
    const entry = this.past.pop();
    if (entry === undefined) {
      return null;
    }
    this.future.push(entry);
    this.document = entry.beforeDocument;
    return this.document;
  }

  /**
   * Re-applies the most recently undone entry.
   *
   * @returns Next document, or `null` when no redo entry exists.
   */
  redo(): WorkflowDocument | null {
    const entry = this.future.pop();
    if (entry === undefined) {
      return null;
    }
    this.past.push(entry);
    this.document = entry.afterDocument;
    return this.document;
  }

  /**
   * Replaces the current document and clears all history entries.
   *
   * @param document New baseline document.
   */
  reset(document: WorkflowDocument): void {
    this.document = cloneDocument(document);
    this.past.length = 0;
    this.future.length = 0;
  }

  /**
   * Returns whether undo history is available.
   *
   * @returns `true` when an undo entry exists.
   */
  canUndo(): boolean {
    return this.past.length > 0;
  }

  /**
   * Returns whether redo history is available.
   *
   * @returns `true` when a redo entry exists.
   */
  canRedo(): boolean {
    return this.future.length > 0;
  }

  /**
   * Returns the label of the next undo entry.
   *
   * @returns Undo label or `null`.
   */
  undoLabel(): string | null {
    return this.past[this.past.length - 1]?.label ?? null;
  }

  /**
   * Returns the label of the next redo entry.
   *
   * @returns Redo label or `null`.
   */
  redoLabel(): string | null {
    return this.future[this.future.length - 1]?.label ?? null;
  }
}
