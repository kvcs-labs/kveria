import type { ReactElement } from "react";
import {
  BookOpen,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Command,
  Copy,
  Cpu,
  Crosshair,
  ExternalLink,
  FileArchive,
  FileAudio,
  FileCode2,
  FileCog,
  FileJson,
  FileQuestion,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  Image,
  Keyboard,
  Layers,
  ListTree,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Network,
  Palette,
  Captions,
  PanelLeft,
  PanelRight,
  Pencil,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  Rows2,
  Save,
  Search,
  Settings,
  Shield,
  Smile,
  Sparkles,
  Square,
  SquareTerminal,
  Tag,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";

/** Shared props accepted by all inline Kveria SVG icons. */
export interface IconProps {
  readonly className?: string;
  readonly size?: number;
}

function wrapLucideIcon(
  IconComponent: LucideIcon,
): (props: IconProps) => ReactElement {
  return function WrappedIcon({
    className,
    size = 16,
  }: IconProps): ReactElement {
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

/** Checkmark icon for selected M3 cards and saved indicators. */
export const IconCheck = wrapLucideIcon(Check);

/** Command icon for Command Palette button and shortcuts. */
export const IconCommand = wrapLucideIcon(Command);

/** Left sidebar toggle icon. */
export const IconSidebar = wrapLucideIcon(PanelLeft);

/** Right context inspector toggle icon. */
export const IconInspector = wrapLucideIcon(PanelRight);

/** Settings gear icon. */
export const IconSettings = wrapLucideIcon(Settings);

/** Terminal prompt icon for Agent PTY Drawer. */
export const IconTerminal = wrapLucideIcon(SquareTerminal);

/** Folder closed icon. */
export const IconFolder = wrapLucideIcon(Folder);

/** Folder open icon. */
export const IconFolderOpen = wrapLucideIcon(FolderOpen);

/** Markdown note file icon. */
export const IconFileText = wrapLucideIcon(FileText);

/** Visual reader media file icon. */
export const IconImage = wrapLucideIcon(Image);

/** Format-aware code file icon. */
export const IconFileCode = wrapLucideIcon(FileCode2);

/** Format-aware JSON data file icon. */
export const IconFileJson = wrapLucideIcon(FileJson);

/** Format-aware spreadsheet / delimited table icon. */
export const IconFileSpreadsheet = wrapLucideIcon(FileSpreadsheet);

/** Format-aware audio file icon. */
export const IconFileAudio = wrapLucideIcon(FileAudio);

/** Format-aware video file icon. */
export const IconFileVideo = wrapLucideIcon(FileVideo);

/** Format-aware archive file icon. */
export const IconFileArchive = wrapLucideIcon(FileArchive);

/** Format-aware configuration file icon. */
export const IconFileCog = wrapLucideIcon(FileCog);

/** Format-aware subtitle / captions file icon. */
export const IconCaptions = wrapLucideIcon(Captions);

/** Generic fallback file icon. */
export const IconFileGeneric = wrapLucideIcon(FileQuestion);

/** Plus icon. */
export const IconPlus = wrapLucideIcon(Plus);

/** Save floppy/disk icon. */
export const IconSave = wrapLucideIcon(Save);

/** Search magnifier icon. */
export const IconSearch = wrapLucideIcon(Search);

/** Shield icon for QCCE grounding and Air-Gap privacy. */
export const IconShield = wrapLucideIcon(Shield);

/** CPU/GPU chip icon for Hardware Acceleration. */
export const IconCpu = wrapLucideIcon(Cpu);

/** Palette icon for M3 appearance settings. */
export const IconPalette = wrapLucideIcon(Palette);

/** Keyboard icon for Hotkeys settings. */
export const IconKeyboard = wrapLucideIcon(Keyboard);

/** Plug icon for Plugins manager. */
export const IconPlug = wrapLucideIcon(Plug);

/** Edit / pen icon for Editor settings & Vim chip. */
export const IconEdit = wrapLucideIcon(Pencil);

/** Chevron right icon. */
export const IconChevronRight = wrapLucideIcon(ChevronRight);

/** Chevron down icon. */
export const IconChevronDown = wrapLucideIcon(ChevronDown);

/** Horizontal split (side-by-side columns) icon. */
export const IconSplitHorizontal = wrapLucideIcon(Columns2);

/** Vertical split (stacked rows) icon. */
export const IconSplitVertical = wrapLucideIcon(Rows2);

/** Pop-out floating window icon. */
export const IconExternalWindow = wrapLucideIcon(ExternalLink);

/** Maximize / zoom pane icon. */
export const IconMaximize = wrapLucideIcon(Maximize2);

/** Restore / unzoom pane icon. */
export const IconMinimize = wrapLucideIcon(Minimize2);

/** Undo layout history icon. */
export const IconUndo = wrapLucideIcon(Undo2);

/** Stacked layers icon for Scratchpad special workspace. */
export const IconLayers = wrapLucideIcon(Layers);

/** Close X icon for tabs, splits, and floating windows. */
export const IconClose = wrapLucideIcon(X);

/** Overflow menu icon (`⋯`) for row and context actions. */
export const IconMoreHorizontal = wrapLucideIcon(MoreHorizontal);

/** Hierarchical tree view icon for Explorer mode switcher. */
export const IconListTree = wrapLucideIcon(ListTree);

/** Virtual cluster groups icon for Explorer mode switcher. */
export const IconBoxes = wrapLucideIcon(Boxes);

/** Knowledge graph network icon for Explorer mode switcher. */
export const IconNetwork = wrapLucideIcon(Network);

/** Sparkles icon for Notion-style item customization. */
export const IconSparkles = wrapLucideIcon(Sparkles);

/** Book open icon for Reading Mode. */
export const IconBookOpen = wrapLucideIcon(BookOpen);

/** Smile icon for offline Emoji picker. */
export const IconSmile = wrapLucideIcon(Smile);

/** Tag icon for accent tags and group assignments. */
export const IconTag = wrapLucideIcon(Tag);

/** Trash icon for deleting virtual groups or resetting customizations. */
export const IconTrash = wrapLucideIcon(Trash2);

/** Upload icon for custom avatar / icon raster image upload. */
export const IconUpload = wrapLucideIcon(Upload);

/** Minimize underscore icon for frameless window control. */
export const IconWindowMinimize = wrapLucideIcon(Minus);

/** Maximize square icon for frameless window control. */
export const IconWindowMaximize = wrapLucideIcon(Square);

/** Restore overlapping squares icon for frameless window control. */
export const IconWindowRestore = wrapLucideIcon(Copy);

/** Zoom in icon for 2D Knowledge Graph. */
export const IconZoomIn = wrapLucideIcon(ZoomIn);

/** Zoom out icon for 2D Knowledge Graph. */
export const IconZoomOut = wrapLucideIcon(ZoomOut);

/** Crosshair / locate icon for 2D Knowledge Graph fit-to-view & focus. */
export const IconCrosshair = wrapLucideIcon(Crosshair);

/** Refresh icon for re-heating 2D Knowledge Graph physics. */
export const IconRefresh = wrapLucideIcon(RefreshCw);

/** Pin icon for pinned graph nodes. */
export const IconPin = wrapLucideIcon(Pin);

/** Workflow document icon for `.kvflow` canonical graph files. */
export const IconWorkflow = wrapLucideIcon(Workflow);
