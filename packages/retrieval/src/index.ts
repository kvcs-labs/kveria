export {
  computeQuoteHash,
  runQccePipeline,
  type EvidenceCard,
  type QcceCandidateRecord,
  type QccePipelineResult,
  type QcceQueryInput,
} from "@kveria/core";
export * from "./coverage.ts";
export * from "./l0-spans.ts";
export * from "./l1-extraction-queue.ts";
export * from "./qcce-wasm.ts";
export * from "./vault-grep.ts";

/** Current `@kveria/retrieval` package release version. */
export const KVERIA_RETRIEVAL_VERSION = "0.1.0";
