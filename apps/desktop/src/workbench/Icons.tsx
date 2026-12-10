import type { ReactElement } from "react";

/** Shared props accepted by all inline Kveria SVG icons. */
export interface IconProps {
  readonly className?: string;
  readonly size?: number;
}

function makeSvgProps(className?: string, size = 16) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    ...(className !== undefined ? { className } : {}),
  };
}

/** Checkmark icon for selected M3 cards and saved indicators. */
export function IconCheck({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

/** Command icon for Command Palette button and shortcuts. */
export function IconCommand({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M7 9a2 2 0 1 1 2-2v10a2 2 0 1 1-2-2h10a2 2 0 1 1-2 2V7a2 2 0 1 1 2 2H7z" />
    </svg>
  );
}

/** Left sidebar toggle icon. */
export function IconSidebar({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  );
}

/** Right context inspector toggle icon. */
export function IconInspector({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </svg>
  );
}

/** Settings gear icon. */
export function IconSettings({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

/** Terminal prompt icon for Agent PTY Drawer. */
export function IconTerminal({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9l3 3-3 3" />
      <path d="M12 15h5" />
    </svg>
  );
}

/** Folder closed icon. */
export function IconFolder({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

/** Folder open icon. */
export function IconFolderOpen({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1H7l-3 9H3V7z" />
      <path d="M6 19l2.5-8h12.5l-2.5 8H6z" />
    </svg>
  );
}

/** Markdown note file icon. */
export function IconFileText({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </svg>
  );
}

/** Visual reader media file icon. */
export function IconImage({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M21 16l-5-5-6 6-2-2-5 5" />
    </svg>
  );
}

/** Plus icon. */
export function IconPlus({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Save floppy/disk icon. */
export function IconSave({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <path d="M17 21v-8H7v8M7 3v5h8" />
    </svg>
  );
}

/** Search magnifier icon. */
export function IconSearch({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

/** Shield icon for QCCE grounding and Air-Gap privacy. */
export function IconShield({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6l7-3z" />
    </svg>
  );
}

/** CPU/GPU chip icon for Hardware Acceleration. */
export function IconCpu({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </svg>
  );
}

/** Palette icon for M3 appearance settings. */
export function IconPalette({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="9" cy="10" r="1" />
      <circle cx="14" cy="9" r="1" />
      <circle cx="15.5" cy="13.5" r="1" />
    </svg>
  );
}

/** Keyboard icon for Hotkeys settings. */
export function IconKeyboard({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </svg>
  );
}

/** Plug icon for Plugins manager. */
export function IconPlug({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8zM12 16v5" />
    </svg>
  );
}

/** Edit / pen icon for Editor settings & Vim chip. */
export function IconEdit({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

/** Chevron right icon. */
export function IconChevronRight({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/** Chevron down icon. */
export function IconChevronDown({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** Horizontal split (side-by-side columns) icon. */
export function IconSplitHorizontal({
  className,
  size,
}: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </svg>
  );
}

/** Vertical split (stacked rows) icon. */
export function IconSplitVertical({
  className,
  size,
}: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 12h18" />
    </svg>
  );
}

/** Pop-out floating window icon. */
export function IconExternalWindow({
  className,
  size,
}: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M14 4h6v6" />
      <path d="M10 14L20 4" />
      <path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
    </svg>
  );
}

/** Maximize / zoom pane icon. */
export function IconMaximize({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M16 3h3a2 2 0 0 1 2 2v3" />
      <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

/** Restore / unzoom pane icon. */
export function IconMinimize({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M4 14h6v6" />
      <path d="M20 10h-6V4" />
      <path d="M14 10l7-7" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

/** Undo layout history icon. */
export function IconUndo({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M9 14L4 9l5-5" />
      <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
    </svg>
  );
}

/** Stacked layers icon for Scratchpad special workspace. */
export function IconLayers({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z" />
      <path d="M3 12l9 4.5 9-4.5" />
      <path d="M3 16.5L12 21l9-4.5" />
    </svg>
  );
}

/** Close X icon for tabs, splits, and floating windows. */
export function IconClose({ className, size }: IconProps): ReactElement {
  return (
    <svg {...makeSvgProps(className, size)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
