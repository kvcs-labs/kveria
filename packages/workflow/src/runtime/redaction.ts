import { redactSecretsAndPaths } from "@kveria/storage";
import type { WorkflowJsonValue, WorkflowStructuredError } from "../types.ts";

const SENSITIVE_KEY_PATTERN =
  /^(?:password|passphrase|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|private[_-]?key|authorization|credential|credentials)$/i;
const REDACTED_VALUE = "[REDACTED]";

/** Runtime redaction configuration over explicit known secrets. */
export interface WorkflowRedactionOptions {
  readonly knownSecrets?: readonly string[];
}

/** Text and structured JSON redactor used before persistence, events, and IPC. */
export interface WorkflowRedactor {
  readonly redactText: (text: string) => string;
  readonly sanitizeJsonValue: (value: WorkflowJsonValue) => WorkflowJsonValue;
  readonly sanitizeStructuredError: (
    error: WorkflowStructuredError,
  ) => WorkflowStructuredError;
}

function expandKnownSecretVariants(secrets: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const raw of secrets) {
    if (typeof raw !== "string" || raw.length === 0) {
      continue;
    }
    variants.add(raw);
    if (raw.length >= 6) {
      const encoded = encodeURIComponent(raw);
      if (encoded !== raw) {
        variants.add(encoded);
      }
      variants.add(Buffer.from(raw, "utf8").toString("base64"));
    }
  }
  return [...variants].sort((a, b) => b.length - a.length);
}

/**
 * Creates a K-10 backed workflow redactor that scrubs secrets, bearer tokens,
 * PEM keys, URL credentials, and host absolute paths from text and structured
 * workflow values before persistence or IPC streaming.
 *
 * @param options Optional explicit known secret literals.
 * @returns Reusable redactor with text, JSON value, and structured error helpers.
 */
export function createWorkflowRedactor(
  options: WorkflowRedactionOptions = {},
): WorkflowRedactor {
  const knownSecrets = expandKnownSecretVariants(options.knownSecrets ?? []);
  const redactText = (text: string): string => {
    if (text.length === 0) {
      return text;
    }
    return redactSecretsAndPaths(text, {
      redactSecrets: true,
      redactPaths: true,
      ...(knownSecrets.length > 0 ? { knownSecrets } : {}),
    });
  };
  const sanitizeJsonValue = (
    value: WorkflowJsonValue,
    active: WeakSet<object> = new WeakSet<object>(),
  ): WorkflowJsonValue => {
    if (typeof value === "string") {
      return redactText(value);
    }
    if (
      value === null ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      return value;
    }
    if (active.has(value)) {
      return "[Circular]";
    }
    active.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map((item) => sanitizeJsonValue(item, active));
      }
      const out: Record<string, WorkflowJsonValue> = {};
      for (const [key, child] of Object.entries(value)) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          out[key] = REDACTED_VALUE;
        } else {
          out[key] = sanitizeJsonValue(child, active);
        }
      }
      return out;
    } finally {
      active.delete(value);
    }
  };
  const sanitizeStructuredError = (
    error: WorkflowStructuredError,
  ): WorkflowStructuredError => {
    const sanitizedDetails =
      error.details !== undefined
        ? (sanitizeJsonValue(
            error.details as unknown as WorkflowJsonValue,
          ) as unknown as Readonly<Record<string, unknown>>)
        : undefined;
    return {
      code: error.code,
      message: redactText(error.message),
      ...(error.nodeId !== undefined ? { nodeId: error.nodeId } : {}),
      ...(error.retryable !== undefined ? { retryable: error.retryable } : {}),
      ...(sanitizedDetails !== undefined ? { details: sanitizedDetails } : {}),
    };
  };
  return {
    redactText,
    sanitizeJsonValue: (value) => sanitizeJsonValue(value),
    sanitizeStructuredError,
  };
}
