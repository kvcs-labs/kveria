import { DEFAULT_WORKFLOW_REGISTRY } from "./default-registry.ts";
import { WorkflowDocumentError } from "./errors.ts";
import { isPlainWorkflowRecord } from "./json.ts";
import { serializeWorkflowDocument } from "./migrations.ts";
import type {
  WorkflowDocument,
  WorkflowEdge,
  WorkflowEdgeKind,
  WorkflowNode,
  WorkflowNodeTypeRegistry,
  WorkflowPosition,
  WorkflowVariable,
} from "./types.ts";
import { validateWorkflowDocument, isValidWorkflowId } from "./validation.ts";

/** Machine-readable error codes emitted by the `.kvflow` authoring DSL. */
export type WorkflowDslErrorCode =
  "DSL_SYNTAX_ERROR" | "DSL_SEMANTIC_ERROR" | "DSL_VALIDATION_ERROR";

/** Structured DSL diagnostic with line, column, path, and message. */
export interface WorkflowDslIssue {
  readonly code: WorkflowDslErrorCode;
  readonly message: string;
  readonly line: number;
  readonly column: number;
  readonly path?: string;
}

/** Result returned by authoring DSL extraction/compilation. */
export interface WorkflowDslCompileResult {
  readonly ok: boolean;
  readonly document: WorkflowDocument | null;
  readonly canonicalJson: string | null;
  readonly errors: readonly WorkflowDslIssue[];
  readonly warnings: readonly string[];
}

/** Options accepted by {@link compileWorkflowDsl}. */
export interface CompileWorkflowDslOptions {
  readonly registry?: WorkflowNodeTypeRegistry;
  readonly strictNodeRegistry?: boolean;
}

interface SourceLine {
  readonly indent: number;
  readonly content: string;
  readonly line: number;
  readonly column: number;
  readonly raw: string;
}

interface ParsedNode {
  readonly value: unknown;
  readonly nextIndex: number;
}

interface ParseContext {
  readonly lines: readonly SourceLine[];
  readonly issues: WorkflowDslIssue[];
  readonly pathLines: Map<
    string,
    { readonly line: number; readonly column: number }
  >;
}

function issue(
  issues: WorkflowDslIssue[],
  code: WorkflowDslErrorCode,
  message: string,
  line: number,
  column = 1,
  path?: string,
): void {
  issues.push({
    code,
    message,
    line,
    column,
    ...(path !== undefined ? { path } : {}),
  });
}

function recordPath(
  context: ParseContext,
  path: string,
  line: SourceLine,
): void {
  if (path.length === 0) {
    return;
  }
  context.pathLines.set(path, { line: line.line, column: line.column });
}

function stripInlineComment(text: string): string {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote !== null) {
      if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "[" || char === "{") {
      depth += 1;
      continue;
    }
    if (char === "]" || char === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (
      char === "#" &&
      depth === 0 &&
      (index === 0 || /\s/.test(text[index - 1] ?? ""))
    ) {
      return text.slice(0, index).trimEnd();
    }
  }
  return text.trimEnd();
}

function tokenizeLines(source: string): {
  readonly lines: SourceLine[];
  readonly issues: WorkflowDslIssue[];
} {
  const lines: SourceLine[] = [];
  const issues: WorkflowDslIssue[] = [];
  const rawLines = source.replace(/\r\n?/g, "\n").split("\n");
  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index] ?? "";
    const lineNo = index + 1;
    if (/^\t+/.test(raw)) {
      issue(
        issues,
        "DSL_SYNTAX_ERROR",
        "Tabs are not allowed for indentation; use spaces.",
        lineNo,
        1,
      );
      continue;
    }
    const indentMatch = /^( *)/.exec(raw);
    const indent = indentMatch?.[1]?.length ?? 0;
    const content = stripInlineComment(raw.slice(indent)).trimEnd();
    if (content.length === 0) {
      continue;
    }
    lines.push({
      indent,
      content,
      line: lineNo,
      column: indent + 1,
      raw,
    });
  }
  return { lines, issues };
}

function splitMappingEntry(
  content: string,
  line: SourceLine,
  issues: WorkflowDslIssue[],
): { readonly key: string; readonly rest: string } | null {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  const colonIndex = (() => {
    for (let index = 0; index < content.length; index += 1) {
      const char = content[index];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (quote !== null) {
        if (char === "\\") {
          escaped = true;
        } else if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (char === "'" || char === '"') {
        quote = char;
        continue;
      }
      if (char === ":") {
        return index;
      }
    }
    return -1;
  })();
  if (colonIndex <= 0) {
    issue(
      issues,
      "DSL_SYNTAX_ERROR",
      "Expected a `key: value` mapping entry.",
      line.line,
      line.column,
    );
    return null;
  }
  let key = content.slice(0, colonIndex).trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  if (key.length === 0) {
    issue(
      issues,
      "DSL_SYNTAX_ERROR",
      "Mapping key must not be empty.",
      line.line,
      line.column,
    );
    return null;
  }
  return { key, rest: content.slice(colonIndex + 1).trim() };
}

function parseQuotedString(
  raw: string,
  line: SourceLine,
  issues: WorkflowDslIssue[],
): string | null {
  const quote = raw[0];
  let out = "";
  let escaped = false;
  for (let index = 1; index < raw.length; index += 1) {
    const char = raw[index] ?? "";
    if (escaped) {
      if (char === "n") {
        out += "\n";
      } else if (char === "t") {
        out += "\t";
      } else if (char === "r") {
        out += "\r";
      } else {
        out += char;
      }
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === quote) {
      if (index !== raw.length - 1) {
        issue(
          issues,
          "DSL_SYNTAX_ERROR",
          "Unexpected characters after quoted string.",
          line.line,
          line.column + index + 1,
        );
        return null;
      }
      return out;
    }
    out += char;
  }
  issue(
    issues,
    "DSL_SYNTAX_ERROR",
    "Unterminated quoted string.",
    line.line,
    line.column,
  );
  return null;
}

function splitFlowItems(inner: string): readonly string[] | null {
  const items: string[] = [];
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let depth = 0;
  let start = 0;
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote !== null) {
      if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "[" || char === "{") {
      depth += 1;
      continue;
    }
    if (char === "]" || char === "}") {
      depth -= 1;
      if (depth < 0) {
        return null;
      }
      continue;
    }
    if (char === "," && depth === 0) {
      items.push(inner.slice(start, index));
      start = index + 1;
    }
  }
  if (quote !== null || depth !== 0) {
    return null;
  }
  const tail = inner.slice(start);
  if (tail.trim().length > 0 || items.length > 0) {
    items.push(tail);
  }
  return items;
}

function parseFlowCollection(
  value: string,
  line: SourceLine,
  issues: WorkflowDslIssue[],
): unknown {
  const open = value[0];
  const close = open === "[" ? "]" : "}";
  if (!value.endsWith(close)) {
    issue(
      issues,
      "DSL_SYNTAX_ERROR",
      "Unterminated inline flow collection.",
      line.line,
      line.column,
    );
    return null;
  }
  const items = splitFlowItems(value.slice(1, -1));
  if (items === null) {
    issue(
      issues,
      "DSL_SYNTAX_ERROR",
      "Malformed inline flow collection.",
      line.line,
      line.column,
    );
    return null;
  }
  if (open === "[") {
    return items.map((item) => {
      const trimmed = item.trim();
      return trimmed.length === 0 ? null : parseScalar(trimmed, line, issues);
    });
  }
  const out: Record<string, unknown> = {};
  for (const item of items) {
    const trimmed = item.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const entry = splitMappingEntry(trimmed, line, issues);
    if (entry === null) {
      continue;
    }
    out[entry.key] =
      entry.rest.length === 0 ? null : parseScalar(entry.rest, line, issues);
  }
  return out;
}

function parseScalar(
  raw: string,
  line: SourceLine,
  issues: WorkflowDslIssue[],
): unknown {
  const value = raw.trim();
  if (value.length === 0) {
    return null;
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return parseQuotedString(value, line, issues);
  }
  if (value.startsWith("[") || value.startsWith("{")) {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return parseFlowCollection(value, line, issues);
    }
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  if (value === "null" || value === "~") {
    return null;
  }
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(value)) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }
  return value;
}

function foldBlockLines(
  lines: readonly string[],
  style: "|" | ">",
  trimTrailing: boolean,
): string {
  if (style === "|") {
    const joined = lines.join("\n");
    return trimTrailing ? joined.replace(/\n+$/, "") : `${joined}\n`;
  }
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim().length === 0) {
      if (current.length > 0) {
        paragraphs.push(current.join(" "));
        current = [];
      }
      paragraphs.push("");
    } else {
      current.push(line.trim());
    }
  }
  if (current.length > 0) {
    paragraphs.push(current.join(" "));
  }
  const joined = paragraphs.join("\n");
  return trimTrailing ? joined.replace(/\n+$/, "") : `${joined}\n`;
}

function parseBlockScalarValue(
  context: ParseContext,
  parentIndent: number,
  startIndex: number,
  style: "|" | ">",
  trimTrailing: boolean,
): ParsedNode {
  const rows: string[] = [];
  let index = startIndex;
  let contentIndent: number | null = null;
  while (index < context.lines.length) {
    const line = context.lines[index];
    if (line === undefined) {
      break;
    }
    if (line.indent <= parentIndent) {
      break;
    }
    if (contentIndent === null) {
      contentIndent = line.indent;
    }
    const sliceAt = Math.min(contentIndent, line.raw.length);
    rows.push(line.raw.slice(sliceAt));
    index += 1;
  }
  return {
    value: foldBlockLines(rows, style, trimTrailing),
    nextIndex: index,
  };
}

function looksLikeMappingLine(content: string): boolean {
  return splitMappingEntryLoose(content) !== null;
}

function splitMappingEntryLoose(
  content: string,
): { readonly key: string; readonly rest: string } | null {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote !== null) {
      if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === ":") {
      if (index === 0) {
        return null;
      }
      return {
        key: content.slice(0, index).trim(),
        rest: content.slice(index + 1).trim(),
      };
    }
  }
  return null;
}

function parseValueAfterKey(
  context: ParseContext,
  key: string,
  rest: string,
  line: SourceLine,
  parentIndent: number,
  nextIndex: number,
  pathPrefix: string,
): ParsedNode {
  const path = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
  recordPath(context, path, line);
  if (rest.length === 0) {
    if (
      nextIndex < context.lines.length &&
      (context.lines[nextIndex]?.indent ?? 0) > parentIndent
    ) {
      const childIndent = context.lines[nextIndex]?.indent ?? parentIndent + 2;
      const child = parseBlock(context, nextIndex, childIndent, path);
      if (context.issues.length > 0 && child.value === undefined) {
        return { value: null, nextIndex: child.nextIndex };
      }
      return child;
    }
    return { value: null, nextIndex };
  }
  if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
    const style = rest.startsWith("|") ? "|" : ">";
    const trimTrailing = rest.endsWith("-");
    return parseBlockScalarValue(
      context,
      parentIndent,
      nextIndex,
      style,
      trimTrailing,
    );
  }
  const parsed = parseScalar(rest, line, context.issues);
  if (
    nextIndex < context.lines.length &&
    (context.lines[nextIndex]?.indent ?? 0) > parentIndent
  ) {
    issue(
      context.issues,
      "DSL_SYNTAX_ERROR",
      "Unexpected indentation after a scalar value.",
      context.lines[nextIndex]?.line ?? line.line,
      context.lines[nextIndex]?.column ?? line.column,
      path,
    );
  }
  return { value: parsed, nextIndex };
}

function parseMapping(
  context: ParseContext,
  startIndex: number,
  indent: number,
  pathPrefix: string,
): ParsedNode {
  const out: Record<string, unknown> = {};
  let index = startIndex;
  while (index < context.lines.length) {
    const line = context.lines[index];
    if (line === undefined) {
      break;
    }
    if (line.indent < indent) {
      break;
    }
    if (line.indent > indent) {
      issue(
        context.issues,
        "DSL_SYNTAX_ERROR",
        "Unexpected indentation.",
        line.line,
        line.column,
        pathPrefix,
      );
      index += 1;
      continue;
    }
    if (line.content === "-" || line.content.startsWith("- ")) {
      break;
    }
    const entry = splitMappingEntry(line.content, line, context.issues);
    if (entry === null) {
      index += 1;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(out, entry.key)) {
      issue(
        context.issues,
        "DSL_SYNTAX_ERROR",
        `Duplicate mapping key "${entry.key}".`,
        line.line,
        line.column,
        pathPrefix.length > 0 ? `${pathPrefix}.${entry.key}` : entry.key,
      );
      index += 1;
      continue;
    }
    const parsed = parseValueAfterKey(
      context,
      entry.key,
      entry.rest,
      line,
      indent,
      index + 1,
      pathPrefix,
    );
    out[entry.key] = parsed.value;
    index = parsed.nextIndex;
  }
  return { value: out, nextIndex: index };
}

function parseSequence(
  context: ParseContext,
  startIndex: number,
  indent: number,
  pathPrefix: string,
): ParsedNode {
  const out: unknown[] = [];
  let index = startIndex;
  let itemIndex = 0;
  while (index < context.lines.length) {
    const line = context.lines[index];
    if (line === undefined) {
      break;
    }
    if (line.indent < indent) {
      break;
    }
    if (line.indent > indent) {
      issue(
        context.issues,
        "DSL_SYNTAX_ERROR",
        "Unexpected indentation inside a sequence.",
        line.line,
        line.column,
        pathPrefix,
      );
      index += 1;
      continue;
    }
    if (!(line.content === "-" || line.content.startsWith("- "))) {
      break;
    }
    const itemPath = `${pathPrefix}[${itemIndex}]`;
    recordPath(context, itemPath, line);
    const rest = line.content === "-" ? "" : line.content.slice(2).trim();
    if (rest.length === 0) {
      if (
        index + 1 < context.lines.length &&
        (context.lines[index + 1]?.indent ?? 0) > indent
      ) {
        const childIndent = context.lines[index + 1]?.indent ?? indent + 2;
        const child = parseBlock(context, index + 1, childIndent, itemPath);
        out.push(child.value);
        index = child.nextIndex;
      } else {
        out.push(null);
        index += 1;
      }
      itemIndex += 1;
      continue;
    }
    if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
      const style = rest.startsWith("|") ? "|" : ">";
      const trimTrailing = rest.endsWith("-");
      const parsed = parseBlockScalarValue(
        context,
        indent,
        index + 1,
        style,
        trimTrailing,
      );
      out.push(parsed.value);
      index = parsed.nextIndex;
      itemIndex += 1;
      continue;
    }
    const entry = looksLikeMappingLine(rest)
      ? splitMappingEntry(rest, line, context.issues)
      : null;
    if (entry === null) {
      const parsed = parseScalar(rest, line, context.issues);
      out.push(parsed);
      index += 1;
      itemIndex += 1;
      continue;
    }
    // Inline mapping entry `- key: value` starts an object whose remaining
    // entries are indented at `indent + 2`.
    const itemIndent = indent + 2;
    const itemObject: Record<string, unknown> = {};
    const firstParsed = parseValueAfterKey(
      context,
      entry.key,
      entry.rest,
      line,
      itemIndent,
      index + 1,
      itemPath,
    );
    itemObject[entry.key] = firstParsed.value;
    index = firstParsed.nextIndex;
    if (index < context.lines.length) {
      const next = context.lines[index];
      if (next !== undefined && next.indent === itemIndent) {
        const parsedRest = parseMapping(context, index, itemIndent, itemPath);
        if (isPlainWorkflowRecord(parsedRest.value)) {
          for (const [key, value] of Object.entries(parsedRest.value)) {
            if (Object.prototype.hasOwnProperty.call(itemObject, key)) {
              issue(
                context.issues,
                "DSL_SYNTAX_ERROR",
                `Duplicate mapping key "${key}".`,
                next.line,
                next.column,
                `${itemPath}.${key}`,
              );
              continue;
            }
            itemObject[key] = value;
          }
        }
        index = parsedRest.nextIndex;
      }
    }
    out.push(itemObject);
    itemIndex += 1;
  }
  return { value: out, nextIndex: index };
}

function parseBlock(
  context: ParseContext,
  startIndex: number,
  indent: number,
  pathPrefix: string,
): ParsedNode {
  const line = context.lines[startIndex];
  if (line === undefined) {
    return { value: null, nextIndex: startIndex };
  }
  if (line.content === "-" || line.content.startsWith("- ")) {
    return parseSequence(context, startIndex, indent, pathPrefix);
  }
  return parseMapping(context, startIndex, indent, pathPrefix);
}

/**
 * Extracts the first fenced `kvflow`/`workflow` block from pasted authoring
 * text, or returns the trimmed source unchanged when no fence is present.
 *
 * @param source Raw markdown or DSL text.
 * @returns Inner DSL source.
 */
export function extractWorkflowDslBlock(source: string): string {
  const lower = source.toLowerCase();
  const markers = ["```kvflow", "```workflow"] as const;
  let fenceStart = -1;
  let markerLength = 0;
  for (const marker of markers) {
    const index = lower.indexOf(marker);
    if (index >= 0 && (fenceStart < 0 || index < fenceStart)) {
      fenceStart = index;
      markerLength = marker.length;
    }
  }
  if (fenceStart < 0) {
    return source;
  }
  let contentStart = fenceStart + markerLength;
  while (
    contentStart < source.length &&
    (source[contentStart] === " " ||
      source[contentStart] === "\t" ||
      source[contentStart] === "\r")
  ) {
    contentStart += 1;
  }
  if (source[contentStart] !== "\n") {
    return source;
  }
  contentStart += 1;
  const fenceEnd = lower.indexOf("```", contentStart);
  if (fenceEnd < 0) {
    return source;
  }
  return source.slice(contentStart, fenceEnd);
}

function lineForPath(
  pathLines: ReadonlyMap<
    string,
    { readonly line: number; readonly column: number }
  >,
  path: string,
): { readonly line: number; readonly column: number } {
  let current = path;
  while (current.length > 0) {
    const found = pathLines.get(current);
    if (found !== undefined) {
      return found;
    }
    const dot = current.lastIndexOf(".");
    const bracket = current.lastIndexOf("[");
    const cut = Math.max(dot, bracket);
    if (cut <= 0) {
      break;
    }
    current = current.slice(0, cut);
  }
  return { line: 1, column: 1 };
}

const NODE_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "typeVersion",
  "label",
  "disabled",
  "config",
  "position",
  "timeoutMs",
  "maxAttempts",
  "retryBackoffMs",
  "cache",
  "sideEffectful",
  "extensions",
  "next",
  "nextTrue",
  "nextFalse",
  "approved",
  "rejected",
]);

const TOP_LEVEL_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "kvflow",
  "format",
  "schemaVersion",
  "engineVersion",
  "id",
  "name",
  "description",
  "metadata",
  "variables",
  "runPolicy",
  "nodes",
  "edges",
  "extensions",
]);

interface EdgePlan {
  readonly sourceId: string;
  readonly targetId: string;
  readonly sourcePort?: string;
  readonly targetPort?: string;
  readonly kind?: WorkflowEdgeKind;
  readonly label?: string;
  readonly id?: string;
}

function asStringList(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [value];
}

function parseEndpoint(
  raw: string,
  nodeIds: ReadonlySet<string>,
  defaultPort: string,
  portLookup: (nodeId: string, direction: "input" | "output") => string,
  direction: "input" | "output",
): { readonly nodeId: string; readonly port: string } | null {
  if (nodeIds.has(raw)) {
    return { nodeId: raw, port: portLookup(raw, direction) || defaultPort };
  }
  const dot = raw.lastIndexOf(".");
  if (dot > 0) {
    const prefix = raw.slice(0, dot);
    const suffix = raw.slice(dot + 1);
    if (nodeIds.has(prefix) && suffix.length > 0) {
      return { nodeId: prefix, port: suffix };
    }
  }
  return null;
}

function autoLayoutNodes(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): readonly WorkflowNode[] {
  const needsLayout = nodes.filter(
    (node) =>
      node.position.x === 0 &&
      node.position.y === 0 &&
      !(node.extensions?.manualPosition === true),
  );
  if (needsLayout.length === 0) {
    return nodes;
  }
  const order = new Map(nodes.map((node, index) => [node.id, index] as const));
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const node of nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of edges) {
    if (!indegree.has(edge.target) || !outgoing.has(edge.source)) {
      continue;
    }
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    outgoing.get(edge.source)?.push(edge.target);
  }
  const depth = new Map<string, number>();
  const queue = nodes
    .filter((node) => (indegree.get(node.id) ?? 0) === 0)
    .map((node) => node.id);
  for (const node of nodes) {
    depth.set(node.id, 0);
  }
  const pending = new Map(indegree);
  while (queue.length > 0) {
    const nodeId = queue.shift() as string;
    for (const target of outgoing.get(nodeId) ?? []) {
      depth.set(
        target,
        Math.max(depth.get(target) ?? 0, (depth.get(nodeId) ?? 0) + 1),
      );
      const next = (pending.get(target) ?? 0) - 1;
      pending.set(target, next);
      if (next === 0) {
        queue.push(target);
      }
    }
  }
  const layerCounts = new Map<number, number>();
  const layouted = new Map<string, WorkflowPosition>();
  const explicitIds = new Set(
    nodes
      .filter((node) => !needsLayout.some((item) => item.id === node.id))
      .map((node) => node.id),
  );
  void explicitIds;
  for (const node of nodes) {
    if (!needsLayout.some((item) => item.id === node.id)) {
      layouted.set(node.id, node.position);
      continue;
    }
    const layer = depth.get(node.id) ?? 0;
    const row = layerCounts.get(layer) ?? 0;
    layerCounts.set(layer, row + 1);
    layouted.set(node.id, {
      x: 80 + layer * 280,
      y: 80 + row * 170,
    });
  }
  void order;
  return nodes.map((node) => ({
    ...node,
    position: layouted.get(node.id) ?? node.position,
  }));
}

/**
 * Compiles a compact YAML-like `kvflow` authoring block into a strict
 * canonical `.kvflow` document with explicit line/column diagnostics.
 *
 * Complexity: Time `O(L + N + E)` over source lines and graph size, Space
 * `O(L + N + E)`.
 *
 * @param source DSL text or markdown fenced `kvflow` block.
 * @param options Optional registry and strict node registry behavior.
 * @returns Compile result containing canonical document/JSON or structured errors.
 */
export function compileWorkflowDsl(
  source: string,
  options: CompileWorkflowDslOptions = {},
): WorkflowDslCompileResult {
  const extracted = extractWorkflowDslBlock(source);
  const tokenized = tokenizeLines(extracted);
  const issues: WorkflowDslIssue[] = [...tokenized.issues];
  const pathLines = new Map<
    string,
    { readonly line: number; readonly column: number }
  >();
  const context: ParseContext = {
    lines: tokenized.lines,
    issues,
    pathLines,
  };
  if (tokenized.lines.length === 0) {
    issue(issues, "DSL_SYNTAX_ERROR", "Workflow DSL source is empty.", 1, 1);
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: [],
    };
  }
  const firstIndent = tokenized.lines[0]?.indent ?? 0;
  const parsed = parseBlock(context, 0, firstIndent, "");
  if (tokenized.lines.length > parsed.nextIndex) {
    const extra = tokenized.lines[parsed.nextIndex];
    if (extra !== undefined) {
      issue(
        issues,
        "DSL_SYNTAX_ERROR",
        "Unexpected content after root mapping.",
        extra.line,
        extra.column,
      );
    }
  }
  if (issues.length > 0) {
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: [],
    };
  }
  if (!isPlainWorkflowRecord(parsed.value)) {
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "Root DSL value must be a mapping.",
      1,
      1,
    );
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: [],
    };
  }
  const root = parsed.value;
  for (const key of Object.keys(root)) {
    if (!TOP_LEVEL_ALLOWED_KEYS.has(key)) {
      const location = lineForPath(pathLines, key);
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Unsupported top-level key "${key}".`,
        location.line,
        location.column,
        key,
      );
    }
  }
  if (root.kvflow !== undefined && root.kvflow !== 1) {
    const location = lineForPath(pathLines, "kvflow");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "kvflow version marker must equal 1.",
      location.line,
      location.column,
      "kvflow",
    );
  }
  if (issues.length > 0) {
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: [],
    };
  }

  const registry = options.registry ?? DEFAULT_WORKFLOW_REGISTRY;
  const strictNodeRegistry = options.strictNodeRegistry !== false;
  const rawId = root.id;
  const rawName = root.name;
  const fallbackId =
    typeof rawName === "string"
      ? `workflow-${rawName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48)}`
      : "";
  const id =
    typeof rawId === "string" && rawId.trim().length > 0
      ? rawId.trim()
      : fallbackId.length > "workflow-".length
        ? fallbackId
        : "";
  const name =
    typeof rawName === "string" && rawName.trim().length > 0
      ? rawName.trim()
      : typeof rawId === "string"
        ? rawId
        : "";
  if (id.length === 0) {
    const location = lineForPath(pathLines, "id");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "Workflow id or name is required.",
      location.line,
      location.column,
      "id",
    );
  } else if (!isValidWorkflowId(id)) {
    const location = lineForPath(pathLines, "id");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "Workflow id must be a valid identifier.",
      location.line,
      location.column,
      "id",
    );
  }
  if (name.trim().length === 0) {
    const location = lineForPath(pathLines, "name");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "Workflow name is required.",
      location.line,
      location.column,
      "name",
    );
  }

  const rawVariables = root.variables ?? [];
  if (!Array.isArray(rawVariables)) {
    const location = lineForPath(pathLines, "variables");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "variables must be a list.",
      location.line,
      location.column,
      "variables",
    );
  }
  const variables: WorkflowVariable[] = [];
  if (Array.isArray(rawVariables)) {
    rawVariables.forEach((entry, index) => {
      if (!isPlainWorkflowRecord(entry)) {
        const location = lineForPath(pathLines, `variables[${index}]`);
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          "Variable entry must be a mapping.",
          location.line,
          location.column,
          `variables[${index}]`,
        );
        return;
      }
      variables.push(entry as unknown as WorkflowVariable);
    });
  }

  const rawPolicy = root.runPolicy ?? {};
  if (!isPlainWorkflowRecord(rawPolicy)) {
    const location = lineForPath(pathLines, "runPolicy");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "runPolicy must be a mapping.",
      location.line,
      location.column,
      "runPolicy",
    );
  }

  const rawNodes = root.nodes ?? [];
  const nodeCandidates: Array<{
    readonly id: string;
    readonly raw: Record<string, unknown>;
    readonly path: string;
  }> = [];
  if (Array.isArray(rawNodes)) {
    rawNodes.forEach((entry, index) => {
      const path = `nodes[${index}]`;
      if (!isPlainWorkflowRecord(entry)) {
        const location = lineForPath(pathLines, path);
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          "Node entry must be a mapping.",
          location.line,
          location.column,
          path,
        );
        return;
      }
      const nodeId =
        typeof entry.id === "string" && entry.id.trim().length > 0
          ? entry.id.trim()
          : `node-${index + 1}`;
      nodeCandidates.push({ id: nodeId, raw: entry, path });
    });
  } else if (isPlainWorkflowRecord(rawNodes)) {
    for (const [nodeId, entry] of Object.entries(rawNodes)) {
      const path = `nodes.${nodeId}`;
      if (!isPlainWorkflowRecord(entry)) {
        const location = lineForPath(pathLines, path);
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          "Node entry must be a mapping.",
          location.line,
          location.column,
          path,
        );
        continue;
      }
      nodeCandidates.push({ id: nodeId, raw: entry, path });
    }
  } else {
    const location = lineForPath(pathLines, "nodes");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "nodes must be a list or mapping keyed by node id.",
      location.line,
      location.column,
      "nodes",
    );
  }

  const seenNodeIds = new Set<string>();
  const nodes: WorkflowNode[] = [];
  const nodeTypes = new Map<string, string>();
  const edgePlans: EdgePlan[] = [];
  for (const candidate of nodeCandidates) {
    const nodeId = candidate.id;
    const validNodeId = isValidWorkflowId(nodeId);
    if (!validNodeId) {
      const location = lineForPath(pathLines, `${candidate.path}.id`);
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Node id "${String(nodeId)}" is not a valid identifier.`,
        location.line,
        location.column,
        `${candidate.path}.id`,
      );
      continue;
    }
    if (seenNodeIds.has(candidate.id)) {
      const location = lineForPath(pathLines, `${candidate.path}.id`);
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Duplicate node id "${candidate.id}".`,
        location.line,
        location.column,
        `${candidate.path}.id`,
      );
      continue;
    }
    seenNodeIds.add(candidate.id);
    const raw = candidate.raw;
    for (const key of Object.keys(raw)) {
      if (!NODE_ALLOWED_KEYS.has(key)) {
        const location = lineForPath(pathLines, `${candidate.path}.${key}`);
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          `Unsupported node key "${key}".`,
          location.line,
          location.column,
          `${candidate.path}.${key}`,
        );
      }
    }
    const type = raw.type;
    if (typeof type !== "string" || type.trim().length === 0) {
      const location = lineForPath(pathLines, `${candidate.path}.type`);
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Node "${candidate.id}" requires a type.`,
        location.line,
        location.column,
        `${candidate.path}.type`,
      );
      continue;
    }
    nodeTypes.set(candidate.id, type);
    const config = isPlainWorkflowRecord(raw.config) ? raw.config : {};
    if (raw.config !== undefined && !isPlainWorkflowRecord(raw.config)) {
      const location = lineForPath(pathLines, `${candidate.path}.config`);
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        "Node config must be a mapping.",
        location.line,
        location.column,
        `${candidate.path}.config`,
      );
    }
    let position: WorkflowPosition = { x: 0, y: 0 };
    if (raw.position !== undefined) {
      if (
        !isPlainWorkflowRecord(raw.position) ||
        typeof raw.position.x !== "number" ||
        typeof raw.position.y !== "number"
      ) {
        const location = lineForPath(pathLines, `${candidate.path}.position`);
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          "Node position must be { x, y } numbers.",
          location.line,
          location.column,
          `${candidate.path}.position`,
        );
      } else {
        position = { x: raw.position.x, y: raw.position.y };
      }
    }
    const node: WorkflowNode = {
      id: candidate.id,
      type,
      typeVersion: typeof raw.typeVersion === "number" ? raw.typeVersion : 1,
      position,
      config: config as WorkflowNode["config"],
      ...(typeof raw.label === "string" ? { label: raw.label } : {}),
      ...(typeof raw.disabled === "boolean" ? { disabled: raw.disabled } : {}),
      ...(typeof raw.timeoutMs === "number"
        ? { timeoutMs: raw.timeoutMs }
        : {}),
      ...(typeof raw.maxAttempts === "number"
        ? { maxAttempts: raw.maxAttempts }
        : {}),
      ...(typeof raw.retryBackoffMs === "number"
        ? { retryBackoffMs: raw.retryBackoffMs }
        : {}),
      ...(raw.cache !== undefined
        ? { cache: raw.cache as WorkflowNode["cache"] }
        : {}),
      ...(typeof raw.sideEffectful === "boolean"
        ? { sideEffectful: raw.sideEffectful }
        : {}),
      ...(isPlainWorkflowRecord(raw.extensions)
        ? { extensions: raw.extensions as WorkflowNode["extensions"] }
        : {}),
    };
    nodes.push(node);

    const addTargets = (
      value: unknown,
      fieldName: string,
      defaultFromPort: string,
      defaultKind: WorkflowEdgeKind,
    ): void => {
      if (value === undefined) {
        return;
      }
      const entries = asStringList(value);
      entries.forEach((item, targetIndex) => {
        if (typeof item === "string") {
          edgePlans.push({
            sourceId: candidate.id,
            targetId: item,
            sourcePort: defaultFromPort,
            kind: defaultKind,
          });
          return;
        }
        if (isPlainWorkflowRecord(item) && typeof item.to === "string") {
          edgePlans.push({
            sourceId: candidate.id,
            targetId: item.to,
            sourcePort:
              typeof item.fromPort === "string"
                ? item.fromPort
                : defaultFromPort,
            ...(typeof item.toPort === "string"
              ? { targetPort: item.toPort }
              : {}),
            kind:
              item.kind === "data" ||
              item.kind === "control" ||
              item.kind === "approval"
                ? item.kind
                : defaultKind,
            ...(typeof item.label === "string" ? { label: item.label } : {}),
            ...(typeof item.id === "string" ? { id: item.id } : {}),
          });
          return;
        }
        const location = lineForPath(
          pathLines,
          `${candidate.path}.${fieldName}`,
        );
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          `Invalid ${fieldName}[${targetIndex}] target; use a node id or { to, fromPort, toPort, kind, label }.`,
          location.line,
          location.column,
          `${candidate.path}.${fieldName}`,
        );
      });
    };
    addTargets(raw.next, "next", "out", "data");
    addTargets(raw.nextTrue, "nextTrue", "true", "data");
    addTargets(raw.nextFalse, "nextFalse", "false", "data");
    addTargets(raw.approved, "approved", "approved", "approval");
    addTargets(raw.rejected, "rejected", "rejected", "approval");
  }

  const rawEdges = root.edges ?? [];
  if (!Array.isArray(rawEdges)) {
    const location = lineForPath(pathLines, "edges");
    issue(
      issues,
      "DSL_SEMANTIC_ERROR",
      "edges must be a list.",
      location.line,
      location.column,
      "edges",
    );
  } else {
    rawEdges.forEach((entry, index) => {
      const path = `edges[${index}]`;
      const location = lineForPath(pathLines, path);
      if (!isPlainWorkflowRecord(entry)) {
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          "Edge entry must be a mapping.",
          location.line,
          location.column,
          path,
        );
        return;
      }
      const from = entry.from;
      const to = entry.to;
      if (typeof from !== "string" || typeof to !== "string") {
        issue(
          issues,
          "DSL_SEMANTIC_ERROR",
          "Edge requires string `from` and `to` endpoints.",
          location.line,
          location.column,
          path,
        );
        return;
      }
      const kind =
        entry.kind === "data" ||
        entry.kind === "control" ||
        entry.kind === "approval"
          ? entry.kind
          : "data";
      edgePlans.push({
        sourceId: from,
        targetId: to,
        sourcePort:
          typeof entry.fromPort === "string" ? entry.fromPort : undefined,
        targetPort:
          typeof entry.targetPort === "string" ? entry.targetPort : undefined,
        kind,
        ...(typeof entry.label === "string" ? { label: entry.label } : {}),
        ...(typeof entry.id === "string" ? { id: entry.id } : {}),
      });
    });
  }

  const edges: WorkflowEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const seenTuples = new Set<string>();
  const portLookup = (
    nodeId: string,
    direction: "input" | "output",
  ): string => {
    const type = nodeTypes.get(nodeId);
    if (type === undefined) {
      return "";
    }
    const registration = registry.get(type, 1);
    if (registration === undefined) {
      return "";
    }
    if (direction === "output") {
      if (
        registration.ports.some(
          (port) => port.direction === "output" && port.id === "out",
        )
      ) {
        return "out";
      }
      return (
        registration.ports.find((port) => port.direction === "output")?.id ?? ""
      );
    }
    if (
      registration.ports.some(
        (port) => port.direction === "input" && port.id === "in",
      )
    ) {
      return "in";
    }
    return (
      registration.ports.find((port) => port.direction === "input")?.id ?? ""
    );
  };
  const nodeIdSet = new Set(nodes.map((node) => node.id));
  let edgeSeq = 0;
  for (const plan of edgePlans) {
    edgeSeq += 1;
    const sourceRaw = plan.sourcePort
      ? `${plan.sourceId}.${plan.sourcePort}`
      : plan.sourceId;
    const sourceEndpoint =
      parseEndpoint(sourceRaw, nodeIdSet, "out", portLookup, "output") ??
      parseEndpoint(plan.sourceId, nodeIdSet, "out", portLookup, "output");
    const targetRaw = plan.targetPort
      ? `${plan.targetId}.${plan.targetPort}`
      : plan.targetId;
    const targetEndpoint =
      parseEndpoint(targetRaw, nodeIdSet, "in", portLookup, "input") ??
      parseEndpoint(plan.targetId, nodeIdSet, "in", portLookup, "input");
    if (sourceEndpoint === null) {
      const location = lineForPath(pathLines, "edges");
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Edge source "${plan.sourceId}" does not reference a declared node.`,
        location.line,
        location.column,
        "edges",
      );
      continue;
    }
    if (targetEndpoint === null) {
      const location = lineForPath(pathLines, "edges");
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Edge target "${plan.targetId}" does not reference a declared node.`,
        location.line,
        location.column,
        "edges",
      );
      continue;
    }
    let sourcePort = plan.sourcePort ?? sourceEndpoint.port;
    if (sourcePort.length === 0) {
      sourcePort = "out";
    }
    let targetPort = plan.targetPort ?? targetEndpoint.port;
    if (targetPort.length === 0) {
      targetPort = "in";
    }
    if (plan.kind === "approval" && plan.targetPort === undefined) {
      const targetType = nodeTypes.get(targetEndpoint.nodeId);
      const targetRegistration =
        targetType !== undefined ? registry.get(targetType, 1) : undefined;
      if (
        targetRegistration?.ports.some(
          (port) => port.direction === "input" && port.id === "approval",
        )
      ) {
        targetPort = "approval";
      }
    }
    const edgeId = plan.id ?? `edge-${edgeSeq}`;
    if (seenEdgeIds.has(edgeId)) {
      const location = lineForPath(pathLines, "edges");
      issue(
        issues,
        "DSL_SEMANTIC_ERROR",
        `Duplicate edge id "${edgeId}".`,
        location.line,
        location.column,
        "edges",
      );
      continue;
    }
    const tuple = `${plan.kind ?? "data"}\u0000${sourceEndpoint.nodeId}\u0000${sourcePort}\u0000${targetEndpoint.nodeId}\u0000${targetPort}`;
    if (seenTuples.has(tuple)) {
      continue;
    }
    seenEdgeIds.add(edgeId);
    seenTuples.add(tuple);
    edges.push({
      id: edgeId,
      source: sourceEndpoint.nodeId,
      target: targetEndpoint.nodeId,
      kind: plan.kind ?? "data",
      sourcePort,
      targetPort,
      ...(plan.label !== undefined ? { label: plan.label } : {}),
    });
  }

  if (issues.length > 0) {
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: [],
    };
  }

  const layoutedNodes = autoLayoutNodes(nodes, edges);
  const rawDocument: Record<string, unknown> = {
    format: "kveria.workflow",
    schemaVersion: 1,
    engineVersion: 1,
    id,
    name,
    ...(root.description !== undefined
      ? { description: root.description }
      : {}),
    ...(root.metadata !== undefined ? { metadata: root.metadata } : {}),
    variables,
    runPolicy: isPlainWorkflowRecord(rawPolicy) ? rawPolicy : {},
    nodes: layoutedNodes,
    edges,
    ...(root.extensions !== undefined ? { extensions: root.extensions } : {}),
  };
  const validation = validateWorkflowDocument(rawDocument, {
    registry,
    requireRegisteredNodeTypes: strictNodeRegistry,
  });
  if (!validation.valid || validation.document === null) {
    for (const validationIssue of validation.issues) {
      const normalizedPath = validationIssue.path.startsWith("document.")
        ? validationIssue.path.slice("document.".length)
        : validationIssue.path;
      const location = lineForPath(pathLines, normalizedPath);
      issue(
        issues,
        "DSL_VALIDATION_ERROR",
        validationIssue.message,
        location.line,
        location.column,
        validationIssue.path,
      );
    }
    if (issues.length === 0) {
      issue(
        issues,
        "DSL_VALIDATION_ERROR",
        validation.errors[0] ?? "Workflow validation failed.",
        1,
        1,
      );
    }
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: validation.warnings,
    };
  }
  let canonicalJson: string;
  try {
    canonicalJson = serializeWorkflowDocument(validation.document);
  } catch (error: unknown) {
    const message =
      error instanceof WorkflowDocumentError
        ? error.message
        : error instanceof Error
          ? error.message
          : "Failed to serialize workflow document.";
    issue(issues, "DSL_VALIDATION_ERROR", message, 1, 1);
    return {
      ok: false,
      document: null,
      canonicalJson: null,
      errors: issues,
      warnings: validation.warnings,
    };
  }
  return {
    ok: true,
    document: validation.document,
    canonicalJson,
    errors: [],
    warnings: validation.warnings,
  };
}

/**
 * Validates an authoring DSL block and returns the canonical `.kvflow` JSON
 * text for preview.
 *
 * @param source DSL text or fenced kvflow block.
 * @param options Optional registry and strict node registry behavior.
 * @returns Compilation result.
 */
export function previewWorkflowDsl(
  source: string,
  options: CompileWorkflowDslOptions = {},
): WorkflowDslCompileResult {
  return compileWorkflowDsl(source, options);
}

/**
 * Compiles and validates an authoring DSL block, throwing on diagnostics.
 *
 * @param source DSL text or fenced kvflow block.
 * @param options Optional registry and strict node registry behavior.
 * @returns Valid canonical workflow document.
 * @throws {WorkflowDocumentError} With explicit DSL diagnostics when invalid.
 */
export function parseWorkflowDslOrThrow(
  source: string,
  options: CompileWorkflowDslOptions = {},
): WorkflowDocument {
  const result = compileWorkflowDsl(source, options);
  if (!result.ok || result.document === null) {
    const first = result.errors[0];
    throw new WorkflowDocumentError(
      "VALIDATION_ERROR",
      first !== undefined
        ? `${first.code} at line ${first.line}: ${first.message}`
        : "Workflow DSL compilation failed.",
      result.errors.map(
        (entry) =>
          `${entry.code} (line ${entry.line}, column ${entry.column}): ${entry.message}`,
      ),
    );
  }
  return result.document;
}
