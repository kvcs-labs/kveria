/** Machine-readable error codes emitted by `.kvflow` validation, runtime, and persistence. */
export type WorkflowErrorCode =
  | "INVALID_DOCUMENT"
  | "INVALID_JSON"
  | "UNSUPPORTED_SCHEMA_VERSION"
  | "UNSUPPORTED_ENGINE_VERSION"
  | "INVALID_ID"
  | "INVALID_NAME"
  | "INVALID_VARIABLE"
  | "INVALID_RUN_POLICY"
  | "INVALID_POSITION"
  | "INVALID_CONFIG"
  | "INVALID_EDGE"
  | "DUPLICATE_ID"
  | "DUPLICATE_EDGE"
  | "MISSING_REFERENCE"
  | "INVALID_PORT"
  | "INVALID_PORT_TYPE"
  | "CYCLE_DETECTED"
  | "PROTOTYPE_POLLUTION"
  | "UNSAFE_CONTENT"
  | "LIMIT_EXCEEDED"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_NODE"
  | "UNSUPPORTED_NODE_VERSION"
  | "CAPABILITY_DENIED"
  | "APPROVAL_REQUIRED"
  | "APPROVAL_DENIED"
  | "WORKFLOW_NOT_FOUND"
  | "CONFLICT"
  | "VALIDATION_ERROR"
  | "NODE_FAILED"
  | "CANCELLED"
  | "TIMEOUT"
  | "BUDGET_EXCEEDED"
  | "INVALID_INPUT"
  | "INVALID_OUTPUT"
  | "INVALID_REGISTRY"
  | "INVALID_CHECKPOINT"
  | "CHECKPOINT_NOT_FOUND"
  | "RUN_NOT_FOUND"
  | "INVALID_STATE"
  | "UNSUPPORTED_OPERATION"
  | "INTERNAL_ERROR";

/** Structured error summary safe to stream over IPC, store, or return from runtime APIs. */
export interface WorkflowStructuredError {
  readonly code: WorkflowErrorCode;
  readonly message: string;
  readonly nodeId?: string;
  readonly retryable?: boolean;
  readonly details?: Readonly<Record<string, unknown>>;
}

/** Cancellation or backoff rejection payload accepted by retryable runtime operations. */
export interface WorkflowRuntimeErrorOptions {
  readonly nodeId?: string;
  readonly retryable?: boolean;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

/**
 * Typed error emitted by `.kvflow` document validation, migrations, runtime,
 * cache, checkpoint, and persistence operations.
 */
export class WorkflowError extends Error {
  /** Machine-readable structured error classification. */
  readonly code: WorkflowErrorCode;
  /** Optional detailed validation issue strings. */
  readonly errors: readonly string[];
  /** Optional node identifier associated with a runtime failure. */
  readonly nodeId?: string;
  /** Whether the failure is eligible for automatic node retry. */
  readonly retryable?: boolean;
  /** Optional bounded structured details for diagnostics. */
  readonly details?: Readonly<Record<string, unknown>>;

  /**
   * Creates a structured workflow error.
   *
   * @param code Machine-readable error code.
   * @param message Human-readable diagnostic message.
   * @param errors Optional validation error lines.
   * @param options Optional node, retry, detail, and cause metadata.
   */
  constructor(
    code: WorkflowErrorCode,
    message: string,
    errors: readonly string[] = [],
    options: WorkflowRuntimeErrorOptions = {},
  ) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "WorkflowError";
    this.code = code;
    this.errors = errors;
    if (options.nodeId !== undefined) {
      this.nodeId = options.nodeId;
    }
    if (options.retryable !== undefined) {
      this.retryable = options.retryable;
    }
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }

  /**
   * Serializes this error into a plain structured summary.
   *
   * @returns Transport-safe structured error object.
   */
  toStructured(): WorkflowStructuredError {
    return {
      code: this.code,
      message: this.message,
      ...(this.nodeId !== undefined ? { nodeId: this.nodeId } : {}),
      ...(this.retryable !== undefined ? { retryable: this.retryable } : {}),
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

/** Error thrown when a `.kvflow` document fails strict validation or migration. */
export class WorkflowDocumentError extends WorkflowError {
  /**
   * Creates a document validation error.
   *
   * @param code Machine-readable document error code.
   * @param message Human-readable summary.
   * @param errors Detailed validation error lines.
   */
  constructor(
    code: WorkflowErrorCode,
    message: string,
    errors: readonly string[] = [],
  ) {
    super(code, message, errors);
    this.name = "WorkflowDocumentError";
  }
}

/**
 * Normalizes an unknown thrown value into a {@link WorkflowError}.
 *
 * @param error Unknown caught value.
 * @param fallbackCode Code used for untyped failures.
 * @param options Optional node identifier and default retryability.
 * @returns Structured workflow error instance.
 */
export function normalizeWorkflowError(
  error: unknown,
  fallbackCode: WorkflowErrorCode = "NODE_FAILED",
  options: WorkflowRuntimeErrorOptions = {},
): WorkflowError {
  if (error instanceof WorkflowError) {
    return error;
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown workflow error.";
  return new WorkflowError(fallbackCode, message, [], {
    ...options,
    cause: error,
  });
}

/**
 * Converts any thrown workflow value into a redacted-able plain structured error.
 *
 * @param error Unknown caught value.
 * @param fallbackCode Fallback code for untyped errors.
 * @param nodeId Optional node identifier to attach.
 * @returns Plain structured error summary.
 */
export function toWorkflowStructuredError(
  error: unknown,
  fallbackCode: WorkflowErrorCode = "NODE_FAILED",
  nodeId?: string,
): WorkflowStructuredError {
  const normalized = normalizeWorkflowError(error, fallbackCode, {
    ...(nodeId !== undefined ? { nodeId } : {}),
  });
  return {
    code: normalized.code,
    message: normalized.message,
    ...(normalized.nodeId !== undefined
      ? { nodeId: normalized.nodeId }
      : nodeId !== undefined
        ? { nodeId }
        : {}),
    ...(normalized.retryable !== undefined
      ? { retryable: normalized.retryable }
      : {}),
    ...(normalized.details !== undefined
      ? { details: normalized.details }
      : {}),
  };
}
