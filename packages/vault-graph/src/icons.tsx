import type { ReactElement } from "react";
import {
  Check,
  ChevronDown,
  Columns2,
  Crosshair,
  ExternalLink,
  FileText,
  Network,
  Pin,
  Plus,
  RefreshCw,
  Rows2,
  Save,
  Search,
  Sparkles,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";

/** Props accepted by Vault Graph inline icons. */
export interface GraphIconProps {
  /** Optional CSS class name. */
  readonly className?: string;
  /** Icon size in CSS pixels. Defaults to `16`. */
  readonly size?: number;
}

function wrapLucideIcon(
  IconComponent: LucideIcon,
): (props: GraphIconProps) => ReactElement {
  return function WrappedIcon({
    className,
    size = 16,
  }: GraphIconProps): ReactElement {
    return (
      <IconComponent
        size={size}
        strokeWidth={1.8}
        aria-hidden="true"
        {...(className !== undefined ? { className } : {})}
      />
    );
  };
}

/** Checkmark icon. */
export const IconCheck = wrapLucideIcon(Check);
/** Chevron down icon. */
export const IconChevronDown = wrapLucideIcon(ChevronDown);
/** Close icon. */
export const IconClose = wrapLucideIcon(X);
/** Crosshair/fit icon. */
export const IconCrosshair = wrapLucideIcon(Crosshair);
/** External-window popout icon. */
export const IconExternalWindow = wrapLucideIcon(ExternalLink);
/** Text file/provenance icon. */
export const IconFileText = wrapLucideIcon(FileText);
/** Network/graph icon. */
export const IconNetwork = wrapLucideIcon(Network);
/** Pin icon. */
export const IconPin = wrapLucideIcon(Pin);
/** Plus icon. */
export const IconPlus = wrapLucideIcon(Plus);
/** Save icon. */
export const IconSave = wrapLucideIcon(Save);
/** Refresh/reheat icon. */
export const IconRefresh = wrapLucideIcon(RefreshCw);
/** Search icon. */
export const IconSearch = wrapLucideIcon(Search);
/** Sparkles/customize icon. */
export const IconSparkles = wrapLucideIcon(Sparkles);
/** Horizontal split icon. */
export const IconSplitHorizontal = wrapLucideIcon(Columns2);
/** Vertical split icon. */
export const IconSplitVertical = wrapLucideIcon(Rows2);
/** Tag icon. */
export const IconTag = wrapLucideIcon(Tag);
/** Zoom in icon. */
export const IconZoomIn = wrapLucideIcon(ZoomIn);
/** Zoom out icon. */
export const IconZoomOut = wrapLucideIcon(ZoomOut);
