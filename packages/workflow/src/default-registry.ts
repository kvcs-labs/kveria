import { BUILTIN_WORKFLOW_REGISTRY } from "./builtins.ts";
import { CORE_WORKFLOW_NODE_TYPES } from "./core-nodes.ts";
import {
  createWorkflowNodeTypeRegistry,
  mergeWorkflowNodeTypeRegistries,
} from "./registry.ts";
import type {
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
} from "./types.ts";

/** Registry containing the built-in test/control primitives plus core node pack v1. */
export const DEFAULT_WORKFLOW_REGISTRY: WorkflowNodeTypeRegistry =
  createWorkflowNodeTypeRegistry([
    ...BUILTIN_WORKFLOW_REGISTRY.list(),
    ...CORE_WORKFLOW_NODE_TYPES,
  ]);

/**
 * Merges additional node registrations into the default workflow registry.
 *
 * @param extra Additional versioned node registrations.
 * @returns Combined registry with deterministic duplicate rejection.
 */
export function createWorkflowRegistryWithExtra(
  extra: readonly WorkflowNodeTypeRegistration[],
): WorkflowNodeTypeRegistry {
  return extra.length > 0
    ? mergeWorkflowNodeTypeRegistries(DEFAULT_WORKFLOW_REGISTRY, extra)
    : DEFAULT_WORKFLOW_REGISTRY;
}

export { CORE_WORKFLOW_NODE_TYPES };
