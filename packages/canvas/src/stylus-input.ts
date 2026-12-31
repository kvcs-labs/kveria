/**
 * Pure pointer classification helpers for stylus and drawing tablet input on
 * the hybrid Canvas panel.
 */

/** Minimal pointer event fields inspected for stylus and panning heuristics. */
export interface CanvasPointerInput {
  /** Pointer device category (`"pen"`, `"touch"`, `"mouse"`, etc.). */
  readonly pointerType?: string;
  /** PointerEvent `button` index representing the button that changed state. */
  readonly button: number;
  /** PointerEvent `buttons` bitmask representing all currently pressed buttons. */
  readonly buttons?: number;
}

const PEN_ERASER_BUTTON = 5;
const PEN_ERASER_BUTTONS_MASK = 32;
const MIDDLE_MOUSE_BUTTON = 1;
const SECONDARY_MOUSE_BUTTON = 2;
const PRIMARY_MOUSE_BUTTON = 0;

const INTERACTIVE_SPACE_SELECTOR =
  "button, a, summary, [role='button'], [role='checkbox'], [role='switch'], [role='menuitem'], [role='option'], [role='tab']";

/**
 * Returns `true` when the pointer event represents a stylus eraser end
 * (`button === 5` or `buttons & 32`).
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event fields to inspect.
 * @returns `true` if the event originates from a pen tail eraser.
 */
export function isPenEraserPointer(event: CanvasPointerInput): boolean {
  return (
    event.pointerType === "pen" &&
    (event.button === PEN_ERASER_BUTTON ||
      ((event.buttons ?? 0) & PEN_ERASER_BUTTONS_MASK) !== 0)
  );
}

/**
 * Returns `true` when the pointer down event should initiate temporary canvas
 * panning regardless of the active tool mode:
 * - middle mouse / auxiliary barrel button (`button === 1`),
 * - stylus secondary barrel button (`pointerType === "pen" && button === 2`), or
 * - Space-hold primary drag (`spacePanActive && button === 0 && !isPenEraserPointer`).
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event fields to inspect.
 * @param spacePanActive Whether the user is currently holding the Space pan modifier.
 * @returns `true` if temporary panning should begin.
 */
export function isTempPanPointer(
  event: CanvasPointerInput,
  spacePanActive: boolean,
): boolean {
  if (event.button === MIDDLE_MOUSE_BUTTON) {
    return true;
  }
  if (event.pointerType === "pen" && event.button === SECONDARY_MOUSE_BUTTON) {
    return true;
  }
  return (
    spacePanActive &&
    event.button === PRIMARY_MOUSE_BUTTON &&
    !isPenEraserPointer(event)
  );
}

/**
 * Determines whether an Ink gesture should accept the given pointer device.
 * When `penOnly` is enabled (palm rejection), only `"pen"` pointers are accepted.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event fields containing `pointerType`.
 * @param penOnly Whether pen-only palm rejection mode is active.
 * @returns `true` if the pointer should be accepted for Ink input.
 */
export function shouldAcceptInkPointer(
  event: Pick<CanvasPointerInput, "pointerType">,
  penOnly: boolean,
): boolean {
  return !penOnly || event.pointerType === "pen";
}

/**
 * Returns `true` when the Space key event target is an editable field or an
 * interactive control that relies on Space for text input or activation.
 *
 * Time complexity: `O(d)` where `d` is DOM ancestor depth. Space complexity: `O(1)`.
 *
 * @param target Event target from a keyboard event.
 * @returns `true` when Space-hold panning must not hijack the key event.
 */
export function isInteractiveSpaceControl(target: EventTarget | null): boolean {
  if (typeof target !== "object" || target === null) {
    return false;
  }
  const element = target as {
    readonly tagName?: string;
    readonly isContentEditable?: boolean;
    readonly closest?: (selector: string) => Element | null;
  };
  if (element.isContentEditable === true) {
    return true;
  }
  if (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT"
  ) {
    return true;
  }
  if (typeof element.closest === "function") {
    return element.closest(INTERACTIVE_SPACE_SELECTOR) !== null;
  }
  return false;
}
