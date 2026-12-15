import type { EvidenceCard } from "@kveria/core";
import type { L0SourceSpan } from "@kveria/retrieval";
import { redactSecretsAndPaths } from "@kveria/storage";
import type { AgentRunnerStreamEvent } from "./types.ts";

function expandKnownSecretVariants(knownSecrets: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const raw of knownSecrets) {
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
 * Applies K-10 secret and host-path redaction to a plain text string.
 *
 * @param raw Raw input text.
 * @param knownSecrets Known secret literals to scrub alongside URL/token patterns.
 * @returns Redacted text safe for transport or persistence.
 */
export function redactTextK10(
  raw: string,
  knownSecrets: readonly string[] = [],
): string {
  return redactSecretsAndPaths(raw, {
    redactSecrets: true,
    redactPaths: true,
    knownSecrets: expandKnownSecretVariants(knownSecrets),
  });
}

/**
 * Recursively applies K-10 secret and path redaction across structured objects and arrays.
 *
 * @param value Arbitrary JSON-like payload.
 * @param knownSecrets Known secret literals to scrub.
 * @param seen WeakSet preventing circular reference loops.
 * @returns Redacted clone safe for outbound stream transport.
 */
export function redactUnknownK10(
  value: unknown,
  knownSecrets: readonly string[],
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactTextK10(value, knownSecrets);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => redactUnknownK10(item, knownSecrets, seen));
  }
  if (typeof value === "object" && value !== null) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        typeof v === "string" &&
        /pass(?:word|phrase)?|secret|token|api[_-]?key|authorization/i.test(k)
      ) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactUnknownK10(v, knownSecrets, seen);
      }
    }
    return out;
  }
  return value;
}

function redactEvidenceCard(
  card: EvidenceCard,
  knownSecrets: readonly string[],
): EvidenceCard {
  return {
    ...card,
    sourceId: redactTextK10(card.sourceId, knownSecrets),
    excerpt: redactTextK10(card.excerpt, knownSecrets),
  };
}

function redactL0Span(
  span: L0SourceSpan,
  knownSecrets: readonly string[],
): L0SourceSpan {
  return {
    ...span,
    relativePath: redactTextK10(span.relativePath, knownSecrets),
    quote: redactTextK10(span.quote, knownSecrets),
  };
}

/**
 * Applies strict KVCS K-10 secret and host-path redaction to an outbound
 * `AgentRunnerStreamEvent` before dispatching across Electron IPC or CLI streams.
 *
 * @param event Raw stream event produced by the runtime and runner.
 * @param knownSecrets Optional explicit secret literals to scrub.
 * @returns K-10 redacted stream event safe for transport.
 */
export function redactAgentRunnerStreamEvent(
  event: AgentRunnerStreamEvent,
  knownSecrets: readonly string[] = [],
): AgentRunnerStreamEvent {
  switch (event.type) {
    case "turn_start":
      return {
        ...event,
        questionPreview: redactTextK10(event.questionPreview, knownSecrets),
        ...(event.contextTelemetry !== undefined
          ? {
              contextTelemetry: {
                ...event.contextTelemetry,
                citedSpans: event.contextTelemetry.citedSpans.map((span) => ({
                  ...span,
                  docId: redactTextK10(span.docId, knownSecrets),
                  title: redactTextK10(span.title, knownSecrets),
                })),
              },
            }
          : {}),
      };
    case "cost_estimate":
      return event;
    case "text_delta":
      return {
        ...event,
        delta: redactTextK10(event.delta, knownSecrets),
      };
    case "thinking_delta":
      return {
        ...event,
        delta: redactTextK10(event.delta, knownSecrets),
      };
    case "tool_call":
      return {
        ...event,
        toolCall: {
          ...event.toolCall,
          argumentsJson: redactTextK10(
            event.toolCall.argumentsJson,
            knownSecrets,
          ),
          ...(event.toolCall.parsedArguments !== undefined
            ? {
                parsedArguments: redactUnknownK10(
                  event.toolCall.parsedArguments,
                  knownSecrets,
                ) as Record<string, unknown>,
              }
            : {}),
        },
      };
    case "approval_required":
      return {
        ...event,
        approval: {
          ...event.approval,
          summary: redactTextK10(event.approval.summary, knownSecrets),
          ...(event.approval.target !== undefined
            ? { target: redactTextK10(event.approval.target, knownSecrets) }
            : {}),
          ...(event.approval.argumentsPreview !== undefined
            ? {
                argumentsPreview: redactUnknownK10(
                  event.approval.argumentsPreview,
                  knownSecrets,
                ) as Readonly<Record<string, unknown>>,
              }
            : {}),
        },
      };
    case "tool_result":
      return {
        ...event,
        outputPreview: redactTextK10(event.outputPreview, knownSecrets),
      };
    case "citations":
      return {
        ...event,
        evidenceCards: event.evidenceCards.map((c) =>
          redactEvidenceCard(c, knownSecrets),
        ),
        ...(event.l0Spans !== undefined
          ? {
              l0Spans: event.l0Spans.map((s) => redactL0Span(s, knownSecrets)),
            }
          : {}),
      };
    case "usage_actual":
      return event;
    case "turn_end":
      return {
        ...event,
        answer: redactTextK10(event.answer, knownSecrets),
        ...(event.statusBanner !== undefined
          ? { statusBanner: redactTextK10(event.statusBanner, knownSecrets) }
          : {}),
        ...(event.touchedPaths !== undefined
          ? {
              touchedPaths: event.touchedPaths.map((p) =>
                redactTextK10(p, knownSecrets),
              ),
            }
          : {}),
      };
    case "error":
      return {
        ...event,
        message: redactTextK10(event.message, knownSecrets),
      };
  }
}
