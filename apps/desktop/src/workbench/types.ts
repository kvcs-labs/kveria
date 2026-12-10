import type { K5CitationSpan } from "../editor/index.ts";

/** Kind of node rendered inside the Vault Explorer tree. */
export type ExplorerNodeKind = "folder" | "note" | "media";

/** Synchronization health status of a Vault source or node. */
export type ExplorerSourceStatus = "synced" | "relocated" | "missing" | "stale";

/** Hierarchical file or folder entry displayed in `VaultExplorer`. */
export interface VaultExplorerNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly path: string;
  readonly kind: ExplorerNodeKind;
  readonly status: ExplorerSourceStatus;
  readonly sourceRefId: string;
  readonly previousPath?: string;
  readonly expanded?: boolean;
  readonly documentText?: string;
  readonly readerPageIndex?: number;
  readonly readerAnchorId?: string;
  readonly children?: readonly VaultExplorerNode[];
}

/** Normalized file/folder descriptor accepted when dropping or adding items. */
export interface DroppedFileEntry {
  readonly name: string;
  readonly path?: string;
  readonly isDirectory?: boolean;
  readonly textContent?: string;
}

/** Verification status of an `EvidenceCard`. */
export type EvidenceStatus = "grounded" | "relocated" | "stale";

/** Active status filter applied in `EvidenceInspector`. */
export type EvidenceFilter = "all" | EvidenceStatus;

/** Modality of the evidence citation target. */
export type EvidenceTargetKind = "note" | "visual";

/** Grounded, relocated, or stale QCCE/K-5 evidence card rendered in `EvidenceInspector`. */
export interface EvidenceCard {
  readonly id: string;
  readonly title: string;
  readonly targetKind: EvidenceTargetKind;
  readonly status: EvidenceStatus;
  readonly sourceId: string;
  readonly sourcePath: string;
  readonly previousPath?: string;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly k5Span?: K5CitationSpan;
  readonly visualAnchorId?: string;
  readonly pageIndex?: number;
  readonly docTitle?: string;
  readonly verificationReason?: string;
}

/** Supported one-click recovery actions exposed by `RecoveryBar`. */
export type RecoveryActionId =
  "locate-moved-folder" | "rebuild-cache" | "verify-citations";

/** Interactive agent runtime preference configurable in `SettingsDialog`. */
export type AgentRuntimePreference = "built-in" | "external-acp";

/** Privacy and cost governance configuration stored in workbench state. */
export interface PrivacyCostSettings {
  readonly airGapped: boolean;
  readonly confirmationThresholdUsd: number;
  readonly perTurnCapUsd: number;
  readonly agentRuntime: AgentRuntimePreference;
}

/** Supported sandboxed execution runtimes for Kveria plugins. */
export type PluginRuntimeKind = "worker" | "wasm" | "mcp" | "native";

/** Supported plugin license identifiers displayed in the plugin manager. */
export type PluginLicenseKind =
  "MIT" | "PROPRIETARY" | "GPL-3.0-or-later" | "Apache-2.0";

/** Current fault-isolation status of an installed plugin. */
export type PluginFaultStatus = "healthy" | "degraded" | "disabled";

/** Metadata descriptor for a plugin managed inside `SettingsDialog`. */
export interface InstalledPluginEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly runtime: PluginRuntimeKind;
  readonly license: PluginLicenseKind;
  readonly sha256: string;
  readonly capabilities: readonly string[];
  readonly faultStatus: PluginFaultStatus;
  readonly enabled: boolean;
  readonly sourceBundleName?: string;
}

/** Structural subset of the Electron preload bridge accessed safely in browser code. */
export interface KveriaRendererBridge {
  readonly relocateVaultSource?: (request: {
    readonly vaultIdOrPath: string;
    readonly sourceRefId: string;
    readonly nextRootUri: string;
  }) => Promise<unknown>;
  readonly runDoctor?: (request: {
    readonly vaultId: string;
    readonly checkHorizons?: boolean;
    readonly checkCharCutoffs?: boolean;
  }) => Promise<unknown>;
  readonly installLocalPlugin?: (request: {
    readonly bundlePath: string;
    readonly expectedBundleSha256?: string;
    readonly overwrite?: boolean;
  }) => Promise<unknown>;
  readonly openPty?: (request: {
    readonly command: string;
    readonly args?: readonly string[];
    readonly cwd?: string;
    readonly cols?: number;
    readonly rows?: number;
    readonly title?: string;
  }) => Promise<{
    readonly sessionId: string;
    readonly pid: number;
    readonly command: string;
    readonly cwd: string;
    readonly cols: number;
    readonly rows: number;
    readonly createdAt: string;
  }>;
  readonly writePty?: (request: {
    readonly sessionId: string;
    readonly data: string;
  }) => Promise<void>;
  readonly resizePty?: (request: {
    readonly sessionId: string;
    readonly cols: number;
    readonly rows: number;
  }) => Promise<void>;
  readonly closePty?: (request: {
    readonly sessionId: string;
  }) => Promise<{ readonly sessionId: string; readonly closed: boolean }>;
  readonly setPtyApproval?: (request: {
    readonly approved: boolean;
  }) => Promise<{ readonly approved: boolean }>;
  readonly onPtyData?: (
    listener: (event: {
      readonly sessionId: string;
      readonly data: string;
    }) => void,
  ) => () => void;
  readonly onPtyExit?: (
    listener: (event: {
      readonly sessionId: string;
      readonly exitCode: number;
      readonly signal?: number;
    }) => void,
  ) => () => void;
}
