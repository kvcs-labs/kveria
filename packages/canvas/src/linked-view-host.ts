import type {
  CanvasLinkedViewFacts,
  CanvasLinkedViewMetadata,
} from "./linked-view.ts";
import type { CanvasDocument } from "./types.ts";

/**
 * Optional host callbacks and facts injected into `CanvasPanel` for generic
 * linked Canvas projection lifecycle UI. Kept free of Electron/DOM bridge
 * imports so the panel stays portable.
 */
export interface CanvasLinkedViewHost {
  /** Current host facts used to compute explicit stale/missing/unavailable diagnostics. */
  readonly facts?: CanvasLinkedViewFacts;
  /** Whether an explicit refresh operation is currently running. */
  readonly refreshing?: boolean;
  /** Optional localized/explicit refresh or lifecycle error message. */
  readonly errorMessage?: string | null;
  /** Explicit user-triggered refresh/re-projection callback. */
  readonly onRefresh?: (
    metadata: CanvasLinkedViewMetadata,
  ) => void | Promise<void>;
  /** Explicit user-triggered save snapshot callback. */
  readonly onSaveSnapshot?: (
    document: CanvasDocument,
    metadata: CanvasLinkedViewMetadata,
  ) => void | Promise<void>;
  /** Optional explicit user-triggered save linked view callback. */
  readonly onSaveLinkedView?: (
    document: CanvasDocument,
    metadata: CanvasLinkedViewMetadata,
  ) => void | Promise<void>;
}
