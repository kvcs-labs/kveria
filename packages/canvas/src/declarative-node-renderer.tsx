import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { isSafeCanvasMediaUrl } from "./sandbox-bridge.ts";
import type {
  CanvasDeclarativeRendererDescriptor,
  CanvasNodeConfigField,
  CanvasNodeDefinition,
} from "./node-registry.ts";
import { resolveCanvasLocalizedText } from "./node-registry.ts";
import type { LocaleId } from "@kveria/core";
import type { CanvasNode } from "./types.ts";
import type { CanvasNodeLabels } from "./nodes.tsx";

/** Props accepted by the host-provided declarative node renderer. */
export interface DeclarativeNodeRendererProps {
  readonly node: CanvasNode;
  readonly definition: CanvasNodeDefinition;
  readonly renderer: CanvasDeclarativeRendererDescriptor;
  readonly displayData: Readonly<Record<string, unknown>>;
  readonly labels: CanvasNodeLabels;
  readonly locale: LocaleId;
  readonly readOnly: boolean;
  readonly resolveMediaUrl?: (value: string, node: CanvasNode) => string | null;
  readonly onUpdateData: (
    nodeId: string,
    patch: Record<string, unknown>,
  ) => void;
}

function readDisplayValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function fieldLabel(field: CanvasNodeConfigField, locale: LocaleId): string {
  return resolveCanvasLocalizedText(field.label, locale);
}

function SafeMarkdown({ text }: { readonly text: string }): ReactNode {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const nodes: ReactNode[] = [];
  lines.forEach((line, index) => {
    const key = `md-line-${index}`;
    if (line.trim().length === 0) {
      return;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading !== null) {
      const level = Math.min(6, heading[1]?.length ?? 1);
      const content = heading[2] ?? "";
      const tag = `h${Math.max(1, level)}` as
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      nodes.push(
        <div
          key={key}
          role="heading"
          aria-level={level}
          className="text-[11px] font-semibold"
        >
          {content}
        </div>,
      );
      void tag;
      return;
    }
    const listItem = /^\s*[-*]\s+(.*)$/.exec(line);
    if (listItem !== null) {
      nodes.push(
        <div
          key={key}
          className="flex gap-1 text-[11px]"
          style={{ color: "var(--text-primary)" }}
        >
          <span aria-hidden="true">•</span>
          <span>{listItem[1] ?? ""}</span>
        </div>,
      );
      return;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote !== null) {
      nodes.push(
        <blockquote
          key={key}
          className="m-0 border-l-2 pl-1.5 text-[11px] italic"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {quote[1] ?? ""}
        </blockquote>,
      );
      return;
    }
    nodes.push(
      <p
        key={key}
        className="m-0 whitespace-pre-wrap break-words text-[11px]"
        style={{ color: "var(--text-primary)" }}
      >
        {line.replaceAll("**", "").replaceAll("`", "")}
      </p>,
    );
  });
  if (nodes.length === 0) {
    return (
      <p
        className="m-0 text-[10px] italic"
        style={{ color: "var(--text-muted)" }}
      >
        —
      </p>
    );
  }
  return <div className="flex min-h-0 flex-col gap-0.5">{nodes}</div>;
}

function DeclarativeField({
  node,
  field,
  value,
  readOnly,
  labels,
  locale,
  onCommit,
}: {
  readonly node: CanvasNode;
  readonly field: CanvasNodeConfigField;
  readonly value: unknown;
  readonly readOnly: boolean;
  readonly labels: CanvasNodeLabels;
  readonly locale: LocaleId;
  readonly onCommit: (next: unknown) => void;
}): ReactNode {
  const label = fieldLabel(field, locale);
  const placeholder =
    field.placeholder !== undefined
      ? resolveCanvasLocalizedText(field.placeholder, locale)
      : label;
  const testId = `kveria-canvas-node-field-${node.id}-${field.key}`;
  const disabled = readOnly || field.readOnly === true;
  const stringValue =
    typeof value === "string" ? value : readDisplayValue(value);
  const [draft, setDraft] = useState(stringValue);
  useEffect(() => {
    setDraft(stringValue);
  }, [stringValue]);
  const inputClass =
    "nodrag nowheel nopan w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] outline-none focus:border-current disabled:opacity-60";
  const controlStyle = {
    color: "var(--text-primary)",
    backgroundColor: "var(--surface-canvas)",
  } as const;
  const commitText = (): void => {
    if (draft !== stringValue) {
      onCommit(draft);
    }
  };
  const handleKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void => {
    if (event.key === "Enter" && field.type !== "textarea") {
      event.currentTarget.blur();
    }
    if (event.key === "Escape") {
      setDraft(stringValue);
      event.currentTarget.blur();
      return;
    }
    event.stopPropagation();
  };
  switch (field.type) {
    case "textarea":
    case "markdown":
      return (
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>{label}</span>
          <textarea
            data-testid={testId}
            aria-label={label}
            value={draft}
            readOnly={disabled}
            disabled={disabled}
            rows={field.type === "markdown" ? 3 : 2}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitText}
            onKeyDown={handleKeyDown}
            className={`${inputClass} resize-none`}
            style={controlStyle}
          />
          {field.type === "markdown" && draft.length > 0 && (
            <div
              data-testid={`${testId}-preview`}
              aria-label={labels.canvasNodeDeclarativeMarkdownLabel}
            >
              <SafeMarkdown text={draft} />
            </div>
          )}
        </label>
      );
    case "number":
    case "integer":
      return (
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>{label}</span>
          <input
            type="number"
            data-testid={testId}
            aria-label={label}
            value={draft}
            readOnly={disabled}
            disabled={disabled}
            step={field.type === "integer" ? 1 : "any"}
            min={field.min}
            max={field.max}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (draft === stringValue) {
                return;
              }
              const parsed = Number(draft);
              if (Number.isFinite(parsed)) {
                onCommit(
                  field.type === "integer" ? Math.trunc(parsed) : parsed,
                );
              } else {
                setDraft(stringValue);
              }
            }}
            onKeyDown={handleKeyDown}
            className={inputClass}
            style={controlStyle}
          />
        </label>
      );
    case "boolean": {
      const checked = value === true;
      return (
        <label className="flex items-center gap-1.5 text-[10px]">
          <input
            type="checkbox"
            data-testid={testId}
            aria-label={label}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onCommit(event.target.checked)}
            className="nodrag nowheel nopan"
          />
          <span style={{ color: "var(--text-primary)" }}>{label}</span>
        </label>
      );
    }
    case "select":
      return (
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>{label}</span>
          <select
            data-testid={testId}
            aria-label={label}
            value={stringValue}
            disabled={disabled}
            onChange={(event) => onCommit(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className={`${inputClass} nodrag nowheel nopan`}
            style={controlStyle}
          >
            {(field.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {resolveCanvasLocalizedText(option.label, locale)}
              </option>
            ))}
          </select>
        </label>
      );
    case "color":
    case "text":
    default:
      return (
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>{label}</span>
          <input
            type="text"
            data-testid={testId}
            aria-label={label}
            value={draft}
            readOnly={disabled}
            disabled={disabled}
            maxLength={field.maxLength}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitText}
            onKeyDown={handleKeyDown}
            className={inputClass}
            style={controlStyle}
          />
        </label>
      );
  }
}

function renderValuePreview(value: unknown): ReactNode {
  if (Array.isArray(value)) {
    return (
      <span className="text-[11px]" style={{ color: "var(--text-primary)" }}>
        {value.map((item) => readDisplayValue(item)).join(", ")}
      </span>
    );
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>);
    return (
      <span className="text-[11px]" style={{ color: "var(--text-primary)" }}>
        {entries
          .map(([key, item]) => `${key}: ${readDisplayValue(item)}`)
          .join(" · ")}
      </span>
    );
  }
  const text = readDisplayValue(value);
  return (
    <span className="text-[11px]" style={{ color: "var(--text-primary)" }}>
      {text.length > 0 ? text : "—"}
    </span>
  );
}

/**
 * Host-provided safe declarative renderer. Renders allowlisted forms, tables,
 * Markdown, images, key-value lists and controls solely from data schemas
 * without injecting plugin JavaScript or raw HTML.
 *
 * @param props Node data, declarative schema, labels and host update callback.
 * @returns Safe React DOM subtree.
 */
export function DeclarativeNodeRenderer(
  props: DeclarativeNodeRendererProps,
): ReactNode {
  const {
    node,
    definition,
    renderer,
    displayData,
    labels,
    locale,
    readOnly,
    resolveMediaUrl,
    onUpdateData,
  } = props;
  const selectedKeys =
    renderer.fields !== undefined
      ? [...renderer.fields]
      : definition.configSchema.fields.map((field) => field.key);
  const fieldsByKey = new Map(
    definition.configSchema.fields.map((field) => [field.key, field] as const),
  );
  const selectedFields: CanvasNodeConfigField[] = [];
  for (const key of selectedKeys) {
    const field = fieldsByKey.get(key);
    if (field !== undefined) {
      selectedFields.push(field);
    }
  }
  const effectivelyReadOnly = readOnly || renderer.readOnly === true;
  const exportFormats = definition.exportCapabilities.map(
    (item) => item.format,
  );
  const updateField = (key: string, next: unknown): void => {
    if (effectivelyReadOnly) {
      return;
    }
    onUpdateData(node.id, { [key]: next });
  };
  const rootTestId = `kveria-canvas-declarative-${node.id}`;
  const ariaLabel = resolveCanvasLocalizedText(definition.label, locale);
  const viewLabel =
    renderer.view === "table"
      ? labels.canvasNodeDeclarativeTableLabel
      : renderer.view === "markdown"
        ? labels.canvasNodeDeclarativeMarkdownLabel
        : renderer.view === "image"
          ? labels.canvasNodeDeclarativeImageLabel
          : labels.canvasNodeDeclarativeFormLabel;
  let body: ReactNode;
  if (renderer.view === "image") {
    const sourceKey =
      renderer.fields?.[0] ??
      definition.configSchema.fields.find((field) => field.type === "text")
        ?.key ??
      "src";
    const rawSource = displayData[sourceKey];
    const resolved =
      typeof rawSource === "string"
        ? (resolveMediaUrl?.(rawSource, node) ?? null)
        : null;
    const safeSource =
      resolved !== null && isSafeCanvasMediaUrl(resolved) ? resolved : null;
    const altSource = displayData.alt;
    const alt =
      typeof altSource === "string" && altSource.length > 0
        ? altSource
        : ariaLabel;
    body =
      safeSource !== null ? (
        <img
          data-testid={`${rootTestId}-image`}
          src={safeSource}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="nodrag nowheel nopan max-h-full min-h-0 w-full max-w-full flex-1 rounded object-contain"
        />
      ) : (
        <span
          data-testid={`${rootTestId}-image-unavailable`}
          className="text-[10px] italic"
          style={{ color: "var(--text-muted)" }}
        >
          {labels.canvasNodeImageUnavailable}
        </span>
      );
  } else if (renderer.view === "markdown") {
    const keys =
      selectedKeys.length > 0
        ? selectedKeys
        : definition.configSchema.fields
            .filter(
              (field) => field.type === "markdown" || field.type === "textarea",
            )
            .map((field) => field.key);
    const markdownParts = keys
      .map((key) => readDisplayValue(displayData[key]))
      .filter((part) => part.length > 0);
    body = (
      <div
        data-testid={`${rootTestId}-markdown`}
        className="min-h-0 overflow-auto"
      >
        {markdownParts.length > 0 ? (
          markdownParts.map((part, index) => (
            <SafeMarkdown key={`md-part-${index}`} text={part} />
          ))
        ) : (
          <span
            style={{ color: "var(--text-muted)" }}
            className="text-[10px] italic"
          >
            {labels.canvasNodeDeclarativeEmpty}
          </span>
        )}
      </div>
    );
  } else if (renderer.view === "table") {
    body = (
      <div
        data-testid={`${rootTestId}-table`}
        className="min-h-0 overflow-auto"
        role="region"
        aria-label={`${ariaLabel}: ${labels.canvasNodeDeclarativeTableLabel}`}
      >
        {selectedFields.length === 0 ? (
          <span
            className="text-[10px] italic"
            style={{ color: "var(--text-muted)" }}
          >
            {labels.canvasNodeDeclarativeEmpty}
          </span>
        ) : (
          <table className="w-full border-collapse text-left text-[10px]">
            <thead>
              <tr>
                {selectedFields.map((field) => (
                  <th
                    key={field.key}
                    scope="col"
                    className="border-b px-1 py-0.5 font-semibold"
                    style={{
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-muted)",
                    }}
                  >
                    {fieldLabel(field, locale)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {selectedFields.map((field) => (
                  <td
                    key={field.key}
                    className="border-b px-1 py-0.5 align-top"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    {renderValuePreview(displayData[field.key])}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        )}
      </div>
    );
  } else if (renderer.view === "key-value") {
    body = (
      <dl
        data-testid={`${rootTestId}-key-value`}
        className="m-0 flex min-h-0 flex-col gap-0.5 overflow-auto text-[11px]"
      >
        {selectedFields.length === 0 ? (
          <span
            className="text-[10px] italic"
            style={{ color: "var(--text-muted)" }}
          >
            {labels.canvasNodeDeclarativeEmpty}
          </span>
        ) : (
          selectedFields.map((field) => (
            <div key={field.key} className="flex items-baseline gap-1.5">
              <dt
                className="shrink-0 text-[10px]"
                style={{ color: "var(--text-muted)" }}
              >
                {fieldLabel(field, locale)}
              </dt>
              <dd className="m-0 min-w-0 truncate">
                {renderValuePreview(displayData[field.key])}
              </dd>
            </div>
          ))
        )}
      </dl>
    );
  } else if (selectedFields.length === 0) {
    body = (
      <span
        data-testid={`${rootTestId}-empty`}
        className="text-[10px] italic"
        style={{ color: "var(--text-muted)" }}
      >
        {labels.canvasNodeDeclarativeEmpty}
      </span>
    );
  } else {
    body = (
      <div
        data-testid={`${rootTestId}-form`}
        role="group"
        aria-label={viewLabel}
        className="flex min-h-0 flex-col gap-1 overflow-auto"
      >
        {selectedFields.map((field) => (
          <DeclarativeField
            key={field.key}
            node={node}
            field={field}
            value={displayData[field.key]}
            readOnly={effectivelyReadOnly}
            labels={labels}
            locale={locale}
            onCommit={(next) => updateField(field.key, next)}
          />
        ))}
      </div>
    );
  }
  return (
    <div
      data-testid={rootTestId}
      data-renderer-tier="declarative"
      data-declarative-view={renderer.view}
      role="group"
      aria-label={ariaLabel}
      className="nodrag nowheel nopan flex min-h-0 flex-1 flex-col gap-1 overflow-hidden"
    >
      <span className="sr-only" data-export-formats={exportFormats.join(",")}>
        {`${labels.canvasNodeExportFormatsLabel}: ${exportFormats.join(", ")}`}
      </span>
      {body}
    </div>
  );
}
