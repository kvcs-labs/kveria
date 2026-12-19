import { DEFAULT_WORKFLOW_REGISTRY } from "./default-registry.ts";
import {
  findWorkflowPort,
  areWorkflowPortTypesCompatible,
} from "./registry.ts";
import type {
  WorkflowDocument,
  WorkflowEdgeKind,
  WorkflowNodeTypeRegistry,
} from "./types.ts";

/** Candidate connection between two workflow node ports. */
export interface WorkflowConnectionCandidate {
  readonly source: string;
  readonly target: string;
  readonly sourcePort: string;
  readonly targetPort: string;
}

/** Machine-readable reason a candidate connection is rejected. */
export type WorkflowConnectionRejectionReason =
  | "missing_node"
  | "missing_port"
  | "self"
  | "invalid_approval"
  | "invalid_type"
  | "input_occupied"
  | "output_exhausted"
  | "duplicate";

/** Result of validating a typed workflow port connection. */
export type WorkflowConnectionValidation =
  | { readonly ok: true; readonly kind: WorkflowEdgeKind }
  | {
      readonly ok: false;
      readonly reason: WorkflowConnectionRejectionReason;
      readonly message: string;
    };

/**
 * Validates a typed connection between workflow node ports, inferring the
 * canonical edge kind (`data`, `control`, or `approval`) and enforcing port
 * direction, compatibility, multiplicity, and duplicate rules.
 *
 * Complexity: Time `O(P + E)` in ports and edges, Space `O(1)`.
 *
 * @param document Current workflow document.
 * @param candidate Source/target node and port identifiers.
 * @param registry Node type registry (defaults to built-in plus core pack).
 * @returns Validation result with inferred edge kind or structured rejection.
 */
export function validateWorkflowConnection(
  document: Pick<WorkflowDocument, "nodes" | "edges">,
  candidate: WorkflowConnectionCandidate,
  registry: WorkflowNodeTypeRegistry = DEFAULT_WORKFLOW_REGISTRY,
): WorkflowConnectionValidation {
  if (candidate.source === candidate.target) {
    return {
      ok: false,
      reason: "self",
      message: "A node cannot connect to itself.",
    };
  }
  const sourceNode = document.nodes.find(
    (node) => node.id === candidate.source,
  );
  const targetNode = document.nodes.find(
    (node) => node.id === candidate.target,
  );
  if (sourceNode === undefined || targetNode === undefined) {
    return {
      ok: false,
      reason: "missing_node",
      message: "Connection references a missing source or target node.",
    };
  }
  const sourceRegistration = registry.get(
    sourceNode.type,
    sourceNode.typeVersion,
  );
  const targetRegistration = registry.get(
    targetNode.type,
    targetNode.typeVersion,
  );
  if (sourceRegistration === undefined || targetRegistration === undefined) {
    return {
      ok: false,
      reason: "missing_port",
      message: "Connection references an unregistered node type.",
    };
  }
  const sourcePort = findWorkflowPort(
    sourceRegistration,
    candidate.sourcePort,
    "output",
  );
  const targetPort = findWorkflowPort(
    targetRegistration,
    candidate.targetPort,
    "input",
  );
  if (sourcePort === undefined || targetPort === undefined) {
    return {
      ok: false,
      reason: "missing_port",
      message: "Connection references a missing port.",
    };
  }
  const approvalSource =
    sourcePort.dataType === "approval" ||
    (sourceRegistration.emitsApproval === true &&
      (candidate.sourcePort === "approved" ||
        candidate.sourcePort === "rejected"));
  const hasControlPort =
    sourcePort.dataType === "control" || targetPort.dataType === "control";
  const hasApprovalPort =
    sourcePort.dataType === "approval" ||
    targetPort.dataType === "approval" ||
    approvalSource;
  let kind: WorkflowEdgeKind;
  if (hasControlPort && !hasApprovalPort) {
    kind = "control";
  } else if (hasApprovalPort) {
    kind = "approval";
    if (!approvalSource) {
      return {
        ok: false,
        reason: "invalid_approval",
        message: "Approval edges require an approval-emitting source port.",
      };
    }
    if (targetPort.dataType !== "approval" && targetPort.dataType !== "any") {
      return {
        ok: false,
        reason: "invalid_approval",
        message: "Approval edges require an approval or any target input port.",
      };
    }
  } else {
    kind = "data";
    if (
      !areWorkflowPortTypesCompatible(sourcePort.dataType, targetPort.dataType)
    ) {
      return {
        ok: false,
        reason: "invalid_type",
        message: `Incompatible port types "${sourcePort.dataType}" -> "${targetPort.dataType}".`,
      };
    }
  }
  if (
    document.edges.some(
      (edge) =>
        edge.kind === kind &&
        edge.source === candidate.source &&
        edge.sourcePort === candidate.sourcePort &&
        edge.target === candidate.target &&
        edge.targetPort === candidate.targetPort,
    )
  ) {
    return {
      ok: false,
      reason: "duplicate",
      message: "An equivalent edge already exists.",
    };
  }
  if (targetPort.multiple !== true) {
    const occupied = document.edges.some(
      (edge) =>
        edge.target === candidate.target &&
        edge.targetPort === candidate.targetPort,
    );
    if (occupied) {
      return {
        ok: false,
        reason: "input_occupied",
        message: `Input port "${candidate.targetPort}" on node "${candidate.target}" already accepts one incoming edge.`,
      };
    }
  }
  if (sourcePort.multiple === false) {
    const outgoing = document.edges.some(
      (edge) =>
        edge.source === candidate.source &&
        edge.sourcePort === candidate.sourcePort,
    );
    if (outgoing) {
      return {
        ok: false,
        reason: "output_exhausted",
        message: `Output port "${candidate.sourcePort}" on node "${candidate.source}" does not allow multiple outgoing edges.`,
      };
    }
  }
  return { ok: true, kind };
}
