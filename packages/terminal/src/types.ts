/** Lifecycle status of an active or exited renderer PTY session. */
export type PtySessionStatus = "active" | "exited";

/** Renderer-side metadata and bounded scrollback snapshot for a PTY session. */
export interface PtySessionRecord {
  readonly sessionId: string;
  readonly title: string;
  readonly command: string;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly status: PtySessionStatus;
  readonly outputBuffer: string;
  readonly pid?: number;
  readonly exitCode?: number;
  readonly signal?: number;
}

/** Input options accepted when opening a new PTY session from the workbench. */
export interface OpenPtySessionInput {
  readonly command?: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly title?: string;
}
