import type { WorkflowNodeMove } from "./history.ts";
import type { WorkflowDocument } from "./types.ts";

/**
 * Computes deterministic left-to-right layered auto-layout moves for all nodes
 * in a workflow document. Cycles fall back to deterministic layer placement.
 *
 * Complexity: Time `O(V + E)` in nodes and edges, Space `O(V + E)`.
 *
 * @param document Workflow document to arrange.
 * @returns Deterministic node move entries for a `node/move` command.
 */
export function computeWorkflowAutoLayout(
  document: Pick<WorkflowDocument, "nodes" | "edges">,
): readonly WorkflowNodeMove[] {
  const order = new Map(document.nodes.map((node, index) => [node.id, index]));
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const node of document.nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of document.edges) {
    if (
      indegree.has(edge.target) &&
      outgoing.has(edge.source) &&
      edge.source !== edge.target
    ) {
      indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
      outgoing.get(edge.source)?.push(edge.target);
    }
  }
  const depth = new Map<string, number>();
  for (const node of document.nodes) {
    depth.set(node.id, 0);
  }
  const queue = document.nodes
    .filter((node) => (indegree.get(node.id) ?? 0) === 0)
    .sort(
      (left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0),
    )
    .map((node) => node.id);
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
  const moves: WorkflowNodeMove[] = [];
  for (const node of document.nodes) {
    const layer = depth.get(node.id) ?? 0;
    const row = layerCounts.get(layer) ?? 0;
    layerCounts.set(layer, row + 1);
    moves.push({
      id: node.id,
      x: 80 + layer * 280,
      y: 80 + row * 170,
    });
  }
  return moves;
}

/**
 * Computes deterministic auto-layout moves with optional pre-existing
 * positions preserved for nodes that already have non-zero coordinates.
 *
 * @param document Workflow document to arrange.
 * @param preservePositioned Keep nodes with non-zero positions untouched.
 * @returns Deterministic node move entries.
 */
export function computeWorkflowAutoLayoutPreserving(
  document: Pick<WorkflowDocument, "nodes" | "edges">,
  preservePositioned = false,
): readonly WorkflowNodeMove[] {
  if (!preservePositioned) {
    return computeWorkflowAutoLayout(document);
  }
  const fixed = new Set(
    document.nodes
      .filter((node) => node.position.x !== 0 || node.position.y !== 0)
      .map((node) => node.id),
  );
  const layouted = computeWorkflowAutoLayout(document);
  return layouted.filter((move) => !fixed.has(move.id));
}
