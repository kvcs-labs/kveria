import {
  CANVAS_LINKED_VIEW_EXTENSION_KEY,
  CANVAS_LINKED_VIEW_LIMITS,
  validateCanvasLinkedViewMetadata,
  type CanvasLinkedViewBinding,
  type CanvasLinkedViewMetadata,
  type CanvasLinkedViewMode,
} from "./linked-view.ts";
import type { CanvasDocument } from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  assertValidCanvasDocument,
  canvasUtf8ByteLength,
  validateCanvasDocument,
} from "./validation.ts";

/** Options accepted when attaching generic linked/snapshot metadata to a projection document. */
export interface AttachCanvasLinkedViewOptions {
  /** Linked or self-contained snapshot mode. */
  readonly mode: CanvasLinkedViewMode;
  /** Validated or raw binding metadata describing plugin/source/params. */
  readonly binding: CanvasLinkedViewBinding;
}

/**
 * Validates and attaches trusted generic linked-view metadata to a projected
 * `.kvcanvas` document.
 *
 * Any plugin-supplied `extensions["kveria.linkedView"]` value is replaced by
 * the host-attached metadata (never trusted from untrusted projection output),
 * all other extensions/unknown fields are preserved, and the final document is
 * re-validated with `assertValidCanvasDocument`.
 *
 * @param projected Projected `.kvcanvas` document (validated or raw payload).
 * @param options Linked/snapshot mode and binding metadata.
 * @returns Validated `.kvcanvas` document carrying the attached metadata.
 * @throws {CanvasDocumentError} When the projected document, binding, or final serialized size is invalid.
 */
export function attachLinkedCanvasView(
  projected: CanvasDocument | unknown,
  options: AttachCanvasLinkedViewOptions,
): CanvasDocument {
  const projectedResult = validateCanvasDocument(projected);
  if (!projectedResult.valid || projectedResult.document === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Invalid projected .kvcanvas document: ${projectedResult.errors[0] ?? "validation failed"}`,
      projectedResult.errors,
    );
  }
  const metadataErrors: string[] = [];
  const metadata = validateCanvasLinkedViewMetadata(
    {
      schemaVersion: 1,
      mode: options.mode,
      binding: options.binding,
    },
    `extensions.${CANVAS_LINKED_VIEW_EXTENSION_KEY}`,
    metadataErrors,
  );
  if (metadata === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Invalid linked view metadata: ${metadataErrors[0] ?? "validation failed"}`,
      metadataErrors,
    );
  }
  const baseExtensions = projectedResult.document.extensions ?? {};
  const nextExtensions = {
    ...baseExtensions,
    [CANVAS_LINKED_VIEW_EXTENSION_KEY]: metadata as unknown as NonNullable<
      CanvasDocument["extensions"]
    >[string],
  };
  const candidate = {
    ...projectedResult.document,
    extensions: nextExtensions,
  };
  const validated = assertValidCanvasDocument(candidate);
  const serializedBytes = canvasUtf8ByteLength(JSON.stringify(validated));
  if (serializedBytes > CANVAS_LINKED_VIEW_LIMITS.maxProjectionBytes) {
    throw new CanvasDocumentError(
      "FILE_TOO_LARGE",
      `Projected canvas exceeds ${CANVAS_LINKED_VIEW_LIMITS.maxProjectionBytes} bytes.`,
    );
  }
  return validated;
}

/**
 * Creates a linked/snapshot projection document from a projected `.kvcanvas`
 * payload and binding metadata (alias of {@link attachLinkedCanvasView}).
 *
 * @param projected Projected `.kvcanvas` document payload.
 * @param options Mode and binding metadata.
 * @returns Validated `.kvcanvas` document with attached linked-view metadata.
 */
export function createLinkedCanvasProjectionDocument(
  projected: CanvasDocument | unknown,
  options: AttachCanvasLinkedViewOptions,
): CanvasDocument {
  return attachLinkedCanvasView(projected, options);
}

/**
 * Returns a self-contained snapshot copy of an existing linked/snapshot
 * `.kvcanvas` document with `mode: "snapshot"` metadata preserving its
 * binding and all other extensions/unknown fields.
 *
 * @param document Existing validated or raw `.kvcanvas` document.
 * @param metadata Optional explicit metadata override; defaults to decoding existing metadata.
 * @returns Validated self-contained snapshot document.
 * @throws {CanvasDocumentError} When the document or metadata is invalid.
 */
export function createCanvasLinkedViewSnapshot(
  document: CanvasDocument | unknown,
  metadata?: CanvasLinkedViewMetadata,
): CanvasDocument {
  const parsed = validateCanvasDocument(document);
  if (!parsed.valid || parsed.document === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Invalid canvas document: ${parsed.errors[0] ?? "validation failed"}`,
      parsed.errors,
    );
  }
  const rawMetadata =
    metadata ??
    (parsed.document.extensions?.[
      CANVAS_LINKED_VIEW_EXTENSION_KEY
    ] as unknown as CanvasLinkedViewMetadata | undefined);
  const errors: string[] = [];
  const validatedMetadata = validateCanvasLinkedViewMetadata(
    rawMetadata,
    `extensions.${CANVAS_LINKED_VIEW_EXTENSION_KEY}`,
    errors,
  );
  if (validatedMetadata === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Invalid linked view metadata: ${errors[0] ?? "metadata missing"}`,
      errors,
    );
  }
  return attachLinkedCanvasView(parsed.document, {
    mode: "snapshot",
    binding: validatedMetadata.binding,
  });
}
