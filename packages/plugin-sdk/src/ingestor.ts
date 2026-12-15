import { computeQuoteHash } from "@kveria/core";

/** Grounded source span emitted by a Kveria document ingestor plugin (KVCS K-5). */
export interface IngestedEvidenceSpan {
  readonly sourceId: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteHash: string;
  readonly excerpt: string;
  readonly tags: readonly string[];
}

/** Input document submitted to an ingestor plugin. */
export interface IngestorInputDocument {
  readonly sourceId: string;
  readonly mediaType: string;
  readonly content: string;
  readonly contentBase64?: string;
}

/** Contract implemented by optional format ingestor plugins (Office, PDF, Media). */
export interface DocumentIngestorPlugin {
  readonly id: string;
  readonly supportedMediaTypes: readonly string[];
  ingest(doc: IngestorInputDocument): Promise<readonly IngestedEvidenceSpan[]>;
}

/**
 * Helper constructing a K-5 compliant evidence span with exact offsets and SHA-256 hash.
 *
 * @param sourceId Stable source reference identifier.
 * @param fullText Full source text.
 * @param startOffset Inclusive UTF-16 start offset.
 * @param endOffset Exclusive UTF-16 end offset.
 * @param tags Semantic index tags extracted from structure/headings.
 * @returns Validated `IngestedEvidenceSpan` ready for KVCS commit operations.
 * @throws {RangeError} When offsets are invalid or produce an empty span.
 */
export function buildGroundedSpan(
  sourceId: string,
  fullText: string,
  startOffset: number,
  endOffset: number,
  tags: readonly string[] = [],
): IngestedEvidenceSpan {
  if (
    !Number.isInteger(startOffset) ||
    !Number.isInteger(endOffset) ||
    startOffset < 0 ||
    endOffset <= startOffset ||
    endOffset > fullText.length
  ) {
    throw new RangeError(
      `Invalid span bounds [${startOffset}, ${endOffset}) for text length ${fullText.length}`,
    );
  }
  const excerpt = fullText.slice(startOffset, endOffset);
  return {
    sourceId,
    startOffset,
    endOffset,
    quoteHash: computeQuoteHash(excerpt),
    excerpt,
    tags: [...tags],
  };
}
