/** Structured CLI output envelope returned by `runCli` and `runCliAsync` for deterministic testing. */
export interface CliExecutionResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly alreadyFlushed?: boolean;
}
