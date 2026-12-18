import type { ReactElement } from "react";
import {
  IconBookOpen,
  IconCaptions,
  IconFileArchive,
  IconFileAudio,
  IconFileCode,
  IconFileCog,
  IconFileGeneric,
  IconFileJson,
  IconFileSpreadsheet,
  IconFileText,
  IconFileVideo,
  IconImage,
  IconPalette,
  IconWorkflow,
  type IconProps,
} from "./Icons.tsx";

/** Semantic file-format category used for Explorer and tab icons. */
export type FileKind =
  | "markdown"
  | "text"
  | "code"
  | "table"
  | "subtitle"
  | "json"
  | "config"
  | "image"
  | "pdf"
  | "comic"
  | "ebook"
  | "archive"
  | "audio"
  | "video"
  | "diagram"
  | "workflow"
  | "file";

const FILE_KINDS_BY_EXTENSION: Readonly<Record<string, FileKind>> = {
  // Markdown & rich text
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  // Plain text
  txt: "text",
  text: "text",
  log: "text",
  rtf: "text",
  // Source code
  ts: "code",
  tsx: "code",
  js: "code",
  jsx: "code",
  mjs: "code",
  cjs: "code",
  py: "code",
  rs: "code",
  go: "code",
  c: "code",
  h: "code",
  cc: "code",
  cpp: "code",
  hpp: "code",
  java: "code",
  kt: "code",
  rb: "code",
  lua: "code",
  sh: "code",
  bash: "code",
  zsh: "code",
  fish: "code",
  nix: "code",
  sql: "code",
  html: "code",
  htm: "code",
  css: "code",
  scss: "code",
  xml: "code",
  // Delimited tables & spreadsheets
  csv: "table",
  tsv: "table",
  xlsx: "table",
  xls: "table",
  ods: "table",
  numbers: "table",
  // Subtitles / transcripts
  srt: "subtitle",
  vtt: "subtitle",
  ass: "subtitle",
  ssa: "subtitle",
  // Structured data
  json: "json",
  jsonc: "json",
  json5: "json",
  jsonl: "json",
  ndjson: "json",
  // Configuration & environment files
  yaml: "config",
  yml: "config",
  toml: "config",
  ini: "config",
  conf: "config",
  cfg: "config",
  env: "config",
  properties: "config",
  // Images
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
  avif: "image",
  heic: "image",
  // Documents
  pdf: "pdf",
  // Comic archives
  cbz: "comic",
  cbr: "comic",
  cbt: "comic",
  cb7: "comic",
  // Ebooks
  epub: "ebook",
  mobi: "ebook",
  azw3: "ebook",
  azw: "ebook",
  // Generic archives
  zip: "archive",
  tar: "archive",
  gz: "archive",
  tgz: "archive",
  bz2: "archive",
  xz: "archive",
  "7z": "archive",
  rar: "archive",
  // Audio
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  oga: "audio",
  flac: "audio",
  m4a: "audio",
  aac: "audio",
  opus: "audio",
  // Video
  mp4: "video",
  m4v: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  // Diagrams / canvases
  kvcanvas: "diagram",
  // Workflow graph documents
  kvflow: "workflow",
  excalidraw: "diagram",
  xmind: "diagram",
  drawio: "diagram",
  // Fallback
  file: "file",
};

const FILE_KIND_ICON: Readonly<
  Record<FileKind, (props: IconProps) => ReactElement>
> = {
  markdown: IconBookOpen,
  text: IconFileText,
  code: IconFileCode,
  table: IconFileSpreadsheet,
  subtitle: IconCaptions,
  json: IconFileJson,
  config: IconFileCog,
  image: IconImage,
  pdf: IconFileText,
  comic: IconBookOpen,
  ebook: IconBookOpen,
  archive: IconFileArchive,
  audio: IconFileAudio,
  video: IconFileVideo,
  diagram: IconPalette,
  workflow: IconWorkflow,
  file: IconFileGeneric,
};

/**
 * Extracts a lowercase extension from a path or bare filename.
 *
 * Time Complexity: O(L) in path length L.
 * Space Complexity: O(L).
 *
 * @param filePath File path or filename.
 * @returns Lowercase extension without a leading dot, or `""` when absent.
 */
export function extractFileExtension(filePath: string): string {
  const baseName = filePath.trim().split(/[\\/]/).pop() ?? "";
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === baseName.length - 1) {
    return "";
  }
  return baseName.slice(dotIdx + 1).toLowerCase();
}

/**
 * Classifies a file path into a semantic format category for icon selection.
 *
 * @param filePath File path or filename.
 * @returns Semantic `FileKind` category; unknown extensions map to `"file"`.
 */
export function classifyFileKind(filePath: string): FileKind {
  const extension = extractFileExtension(filePath);
  return FILE_KINDS_BY_EXTENSION[extension] ?? "file";
}

/** Props accepted by `FileTypeIcon`. */
export interface FileTypeIconProps {
  /** File path or filename used to select the icon family and tint. */
  readonly filePath: string;
  /** Icon width/height in pixels. */
  readonly size?: number;
}

/**
 * Renders a decorative, format-aware file icon tinted via theme tokens.
 *
 * @param props File path and optional icon size.
 * @returns Inline icon wrapper carrying `data-file-kind` for styling and tests.
 */
export function FileTypeIcon({
  filePath,
  size = 14,
}: FileTypeIconProps): ReactElement {
  const kind = classifyFileKind(filePath);
  const IconComponent = FILE_KIND_ICON[kind];
  return (
    <span
      aria-hidden="true"
      className="kveria-file-icon inline-flex shrink-0 items-center justify-center"
      data-file-kind={kind}
      data-testid="kveria-file-type-icon"
    >
      <IconComponent size={size} />
    </span>
  );
}
