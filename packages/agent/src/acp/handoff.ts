import { randomUUID } from "node:crypto";
import {
  buildRuntimeHandoffContextRef,
  formatRuntimeHandoffOverflowPayload,
  MAX_CONTEXT_REF_BYTES,
  utf8ByteLength,
  type ContextRef,
  type ContextRefOverflowBlob,
  type DialogueEntry,
  type RuntimeHandoffToolOutcome,
} from "@kveria/core";
import {
  redactSecretsAndPaths,
  type ContextRefRecord,
  type EpisodicMemoryStore,
  type HarnessDatabase,
  type HarnessTurnRecord,
  type VaultBlobStore,
} from "@kveria/storage";

/** Input options accepted by `prepareRuntimeSwitchHandoff`. */
export interface PrepareRuntimeSwitchHandoffOptions {
  /** Open Vault-scoped `harness.sqlite` ledger. */
  readonly harnessDb: HarnessDatabase;
  /** Redacted episodic store over `harnessDb`. */
  readonly episodic: EpisodicMemoryStore;
  /** Vault-scoped SHA-256 blob store used for overflow handoff context spilling. */
  readonly blobStore: VaultBlobStore;
  /** Active session identifier. */
  readonly sessionId: string;
  /** Source runtime label (`"builtin"` or `"acp"` or adapter ID). */
  readonly fromRuntime: string;
  /** Destination runtime label (`"builtin"` or `"acp"` or adapter ID). */
  readonly toRuntime: string;
  /** Optional explicit secret literals to scrub per KVCS K-10. */
  readonly knownSecrets?: readonly string[];
  /** Optional strict JSON byte cap (clamped to `<= 12288`). */
  readonly maxBytes?: number;
  /** Optional ISO-8601 timestamp generator. */
  readonly nowIso?: () => string;
}

/** Result returned by `prepareRuntimeSwitchHandoff` when prior turns exist. */
export interface PreparedRuntimeSwitchHandoff {
  /** Strictly bounded (`<= 12 KiB`) deterministic `ContextRef` with `kind: "runtime-handoff"`. */
  readonly contextRef: ContextRef;
  /** Persisted `context_refs` row linked to the session's current head turn. */
  readonly contextRefRecord: ContextRefRecord;
  /** Overflow blob pointer when full redacted handoff context spilled to `VaultBlobStore`. */
  readonly overflowBlob?: ContextRefOverflowBlob;
}

function parsePriorContextRef(
  harnessDb: HarnessDatabase,
  sessionId: string,
): ContextRef | undefined {
  const refs = harnessDb.listContextRefs(sessionId);
  for (let i = refs.length - 1; i >= 0; i -= 1) {
    const row = refs[i];
    if (row === undefined) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(row.refJson);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        ((parsed as { kind?: unknown }).kind === "head-truncation" ||
          (parsed as { kind?: unknown }).kind === "runtime-handoff") &&
        typeof (parsed as { spanSha256?: unknown }).spanSha256 === "string"
      ) {
        return parsed as ContextRef;
      }
    } catch {
      // Ignore malformed historical refs cleanly.
    }
  }
  return undefined;
}

function collectTurnDocIds(turns: readonly HarnessTurnRecord[]): string[] {
  const docIds = new Set<string>();
  for (const turn of turns) {
    const rawDocIds = turn.metadata.docIds;
    if (Array.isArray(rawDocIds)) {
      for (const item of rawDocIds) {
        if (typeof item === "string" && item.trim().length > 0) {
          docIds.add(item.trim());
        }
      }
    }
  }
  return [...docIds].sort((a, b) => a.localeCompare(b));
}

function shouldSpillHandoffOverflow(
  fullPayload: string,
  trialRef: ContextRef,
  expectedCommits: readonly string[],
  expectedDocIds: readonly string[],
  expectedTouchedDocs: readonly string[],
  expectedDecisions: readonly string[],
  expectedToolNames: readonly string[],
  effectiveMaxBytes: number,
): boolean {
  if (utf8ByteLength(fullPayload) > effectiveMaxBytes - 1024) {
    return true;
  }
  if (trialRef.commitIds.length < expectedCommits.length) {
    return true;
  }
  if ((trialRef.docIds?.length ?? 0) < expectedDocIds.length) {
    return true;
  }
  if (trialRef.touchedDocs.length < expectedTouchedDocs.length) {
    return true;
  }
  if ((trialRef.decisions?.length ?? 0) < expectedDecisions.length) {
    return true;
  }
  if (trialRef.toolNames.length < expectedToolNames.length) {
    return true;
  }
  // Check whether any entry content or outcome text exceeded the summary cap.
  const fullNormalized = fullPayload.replace(/\s+/g, " ").trim();
  if (
    fullNormalized.length > 0 &&
    utf8ByteLength(trialRef.summary) + 128 < utf8ByteLength(fullPayload) &&
    trialRef.byteLength >= effectiveMaxBytes - 512
  ) {
    return true;
  }
  return false;
}

/**
 * Generates and persists a deterministic, strictly bounded (`<= 12 KiB`)
 * `ContextRef` (`kind: "runtime-handoff"`) when switching runtimes mid-session
 * (`builtin -> acp`, `acp -> builtin`, or launching ACP on an existing session
 * that already has turns). Any overflow context beyond the `<= 12 KiB` cap is
 * K-10 redacted, spilled to `VaultBlobStore`, and referenced via
 * `overflowBlob` (`sha256`, `byteSize`, `blobId`).
 *
 * Time Complexity: O(T log T + D + C), over prior turns, decisions, and tool calls.
 * Space Complexity: O(T + B) where B is full redacted transcript bytes.
 *
 * @param options Harness DB, episodic store, blob store, session ID, and runtime labels.
 * @returns Persisted `ContextRef` handoff metadata, or `undefined` if the session has no prior turns.
 */
export async function prepareRuntimeSwitchHandoff(
  options: PrepareRuntimeSwitchHandoffOptions,
): Promise<PreparedRuntimeSwitchHandoff | undefined> {
  const { harnessDb, episodic, blobStore, sessionId } = options;
  const session = harnessDb.getSession(sessionId);
  if (session === undefined) {
    return undefined;
  }

  const timeline = episodic.getSessionTimeline(sessionId, { limit: 1000 });
  if (timeline.turns.length === 0) {
    return undefined;
  }

  const headTurn = timeline.turns.at(-1)!;
  const redact = (text: string): string =>
    redactSecretsAndPaths(text, {
      redactSecrets: true,
      redactPaths: true,
      knownSecrets: options.knownSecrets,
    });

  const entries: DialogueEntry[] = timeline.turns.map((turn) => ({
    id: turn.id,
    role: turn.role === "system" ? "user" : turn.role,
    content: redact(turn.contentPreview),
    ...(turn.contentBlobSha256 !== null
      ? { blobSha256: turn.contentBlobSha256 }
      : {}),
    byteLength: turn.contentByteLength,
    touchedPaths: turn.touchedPaths.map(redact),
    producedCommits: turn.producedCommits,
  }));

  const commitSet = new Set<string>();
  const touchedSet = new Set<string>();
  for (const turn of timeline.turns) {
    for (const commit of turn.producedCommits) {
      if (commit.trim().length > 0) {
        commitSet.add(commit.trim());
      }
    }
    for (const path of turn.touchedPaths) {
      const cleanPath = redact(path).trim();
      if (cleanPath.length > 0) {
        touchedSet.add(cleanPath);
      }
    }
  }
  for (const dec of timeline.decisions) {
    for (const commit of dec.producedCommits) {
      if (commit.trim().length > 0) {
        commitSet.add(commit.trim());
      }
    }
    for (const path of dec.touchedPaths) {
      const cleanPath = redact(path).trim();
      if (cleanPath.length > 0) {
        touchedSet.add(cleanPath);
      }
    }
  }

  const toolNameSet = new Set<string>();
  const toolOutcomes: RuntimeHandoffToolOutcome[] = [];
  for (const tc of timeline.toolCalls) {
    toolNameSet.add(tc.toolName);
    for (const commit of tc.producedCommits) {
      if (commit.trim().length > 0) {
        commitSet.add(commit.trim());
      }
    }
    for (const path of tc.touchedPaths) {
      const cleanPath = redact(path).trim();
      if (cleanPath.length > 0) {
        touchedSet.add(cleanPath);
      }
    }
    const rawOutcome =
      tc.outputPreview.trim().length > 0 ? tc.outputPreview : tc.inputPreview;
    toolOutcomes.push({
      toolName: tc.toolName,
      status: tc.status,
      ...(rawOutcome.trim().length > 0 ? { summary: redact(rawOutcome) } : {}),
    });
  }

  const decisions = timeline.decisions.map((dec) => {
    const rationale = dec.rationale.trim();
    return rationale.length > 0
      ? redact(`[${dec.status}] ${dec.title}: ${rationale}`)
      : redact(`[${dec.status}] ${dec.title}`);
  });

  const commitIds = [...commitSet].sort((a, b) => a.localeCompare(b));
  const docIds = collectTurnDocIds(timeline.turns);
  const touchedDocs = [...touchedSet].sort((a, b) => a.localeCompare(b));
  const priorContextRef = parsePriorContextRef(harnessDb, sessionId);
  const effectiveMaxBytes = Math.min(
    MAX_CONTEXT_REF_BYTES,
    Math.max(256, Math.floor(options.maxBytes ?? MAX_CONTEXT_REF_BYTES)),
  );

  const handoffInput = {
    sessionId,
    fromRuntime: options.fromRuntime,
    toRuntime: options.toRuntime,
    entries,
    decisions,
    toolOutcomes,
    commitIds,
    docIds,
    touchedDocs,
    priorContextRef,
    zone1Sha256: session.pinnedPromptRevisionSha256 ?? undefined,
    redactText: redact,
    maxBytes: effectiveMaxBytes,
  } as const;

  const fullOverflowPayload = formatRuntimeHandoffOverflowPayload(handoffInput);
  const trialRef = buildRuntimeHandoffContextRef(handoffInput);

  let overflowBlob: ContextRefOverflowBlob | undefined;
  let finalRef = trialRef;

  if (
    shouldSpillHandoffOverflow(
      fullOverflowPayload,
      trialRef,
      commitIds,
      docIds,
      touchedDocs,
      decisions,
      [...toolNameSet],
      effectiveMaxBytes,
    )
  ) {
    const putRes = await blobStore.put(fullOverflowPayload);
    overflowBlob = {
      blobId: putRes.sha256,
      sha256: putRes.sha256,
      byteSize: putRes.byteLength,
    };
    finalRef = buildRuntimeHandoffContextRef({
      ...handoffInput,
      overflowBlob,
    });
  }

  const createdAt = options.nowIso?.() ?? new Date().toISOString();
  const contextRefRecord = harnessDb.recordContextRef({
    id: `cref-handoff-${headTurn.id}-${finalRef.spanSha256.slice(0, 12)}-${randomUUID().slice(0, 8)}`,
    sessionId,
    turnId: headTurn.id,
    kind: finalRef.kind,
    refJson: finalRef.refJson,
    byteLength: finalRef.byteLength,
    blobSha256: overflowBlob?.sha256 ?? null,
    createdAt,
  });

  return {
    contextRef: finalRef,
    contextRefRecord,
    ...(overflowBlob !== undefined ? { overflowBlob } : {}),
  };
}

/**
 * Formats an ACP user prompt prepended with a strictly bounded `<= 12 KiB`
 * `ContextRef` runtime handoff header so the external ACP agent receives
 * compact prior context without leaking secrets or bloating tokens.
 *
 * Time Complexity: O(P + H), where P is prompt length and H is handoff JSON length.
 * Space Complexity: O(P + H).
 *
 * @param promptText User prompt for the current turn.
 * @param handoffRef Bounded `ContextRef` produced by `prepareRuntimeSwitchHandoff`.
 * @returns Combined ACP prompt string.
 * @throws {Error} If `handoffRef.byteLength` exceeds `MAX_CONTEXT_REF_BYTES`.
 */
export function formatAcpPromptWithHandoff(
  promptText: string,
  handoffRef: ContextRef,
): string {
  if (utf8ByteLength(handoffRef.refJson) > MAX_CONTEXT_REF_BYTES) {
    throw new Error(
      `Runtime handoff ContextRef exceeds ${MAX_CONTEXT_REF_BYTES} bytes.`,
    );
  }
  return `[Kveria ContextRef Handoff (${handoffRef.byteLength} bytes)]\n${handoffRef.refJson}\n\n[User Request]\n${promptText}`;
}
