/** Allowed SQLite scalar binding and column values across runtimes. */
export type SqliteValue = string | number | bigint | Uint8Array | null;

/** Normalized plain-object representation of a single SQLite result row. */
export type SqliteRow = Record<string, SqliteValue>;

/** Summary returned after executing a mutating SQLite statement. */
export interface SqliteRunResult {
  readonly changes: number;
  readonly lastInsertRowid: number | bigint;
}

/** Supported built-in zero-C++ SQLite driver backends. */
export type SqliteDriverKind = "bun:sqlite" | "node:sqlite";

/** Options accepted when opening a runtime-agnostic SQLite connection. */
export interface SqliteOpenOptions {
  readonly filename: string;
  readonly driver?: SqliteDriverKind;
  readonly readonly?: boolean;
  readonly busyTimeoutMs?: number;
}

/** Normalized prepared statement interface shared across Bun and Node drivers. */
export interface SqliteStatement<TRow extends SqliteRow = SqliteRow> {
  /**
   * Executes the prepared statement and returns the first matching row, if any.
   *
   * @param params Positional SQLite binding parameters.
   * @returns Cloned row object or `undefined` when no row matched.
   */
  get(...params: SqliteValue[]): TRow | undefined;

  /**
   * Executes the prepared statement and returns all matching rows.
   *
   * @param params Positional SQLite binding parameters.
   * @returns Array of cloned row objects.
   */
  all(...params: SqliteValue[]): TRow[];

  /**
   * Executes a mutating prepared statement (`INSERT`, `UPDATE`, `DELETE`).
   *
   * @param params Positional SQLite binding parameters.
   * @returns Change count and last inserted rowid.
   */
  run(...params: SqliteValue[]): SqliteRunResult;
}

/** Runtime-agnostic SQLite adapter abstracting `bun:sqlite` and `node:sqlite`. */
export interface SqliteAdapter {
  readonly driver: SqliteDriverKind;
  readonly filename: string;

  /**
   * Executes one or more SQL statements without returning result rows.
   *
   * @param sql SQL batch to execute.
   */
  exec(sql: string): void;

  /**
   * Compiles a parameterized SQL statement.
   *
   * @param sql Parameterized SQL query or DML statement.
   * @returns Normalized prepared statement wrapper.
   */
  prepare<TRow extends SqliteRow = SqliteRow>(
    sql: string,
  ): SqliteStatement<TRow>;

  /**
   * Runs `fn` atomically inside a transaction (or nested `SAVEPOINT`).
   *
   * @param fn Callback executed inside the active transaction scope.
   * @returns Value returned by `fn`.
   */
  transaction<T>(fn: () => T): T;

  /**
   * Executes a validated `PRAGMA` statement and returns normalized rows.
   *
   * @param pragmaSql Safe PRAGMA clause (for example, `"foreign_keys = ON"`).
   * @returns Normalized PRAGMA result rows.
   * @throws {Error} If `pragmaSql` fails validation.
   */
  pragma<T extends SqliteRow = SqliteRow>(pragmaSql: string): T[];

  /** Closes the underlying database connection. */
  close(): void;
}

/** Minimal duck-typed subset of Node's `StatementSync` API. */
export interface NodeStatementSyncLike {
  get(...params: SqliteValue[]): Record<string, SqliteValue> | undefined;
  all(...params: SqliteValue[]): Record<string, SqliteValue>[];
  run(...params: SqliteValue[]): {
    readonly changes: number | bigint;
    readonly lastInsertRowid: number | bigint;
  };
}

/** Minimal duck-typed subset of Node's `DatabaseSync` API. */
export interface NodeDatabaseSyncLike {
  exec(sql: string): void;
  prepare(sql: string): NodeStatementSyncLike;
  close(): void;
}

interface RawStatementLike {
  get(...params: SqliteValue[]): Record<string, unknown> | null | undefined;
  all(...params: SqliteValue[]): Array<Record<string, unknown>>;
  run(...params: SqliteValue[]): {
    readonly changes: number | bigint;
    readonly lastInsertRowid: number | bigint;
  };
}

interface RawDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): RawStatementLike;
  close(): void;
}

interface NodeSqliteModuleLike {
  readonly DatabaseSync?: new (
    filename: string,
    options?: { readonly readOnly?: boolean },
  ) => NodeDatabaseSyncLike;
}

interface BunSqliteModuleLike {
  readonly Database?: new (
    filename: string,
    options?: { readonly readonly?: boolean; readonly create?: boolean },
  ) => RawDatabaseLike;
}

const DEFAULT_BUSY_TIMEOUT_MS = 5000;
const MAX_BUSY_TIMEOUT_MS = 600_000;
const BUN_SQLITE_SPECIFIER: string = "bun:sqlite";
const NODE_SQLITE_SPECIFIER: string = "node:sqlite";
const SAFE_PRAGMA_PATTERN =
  /^(?:PRAGMA\s+)?([a-zA-Z_][a-zA-Z0-9_]*(?:\([a-zA-Z0-9_,\s]+\))?(?:\s*=\s*[a-zA-Z0-9_]+)?)$/i;

function normalizeRow<TRow extends SqliteRow>(
  row: Record<string, unknown> | null | undefined,
): TRow | undefined {
  if (row === null || row === undefined) {
    return undefined;
  }
  return { ...row } as TRow;
}

function normalizeRows<TRow extends SqliteRow>(
  rows: readonly Record<string, unknown>[],
): TRow[] {
  return rows.map((row) => ({ ...row }) as TRow);
}

function validateBusyTimeoutMs(busyTimeoutMs: number | undefined): number {
  if (busyTimeoutMs === undefined) {
    return DEFAULT_BUSY_TIMEOUT_MS;
  }
  if (
    !Number.isInteger(busyTimeoutMs) ||
    busyTimeoutMs <= 0 ||
    busyTimeoutMs > MAX_BUSY_TIMEOUT_MS
  ) {
    throw new Error(
      `busyTimeoutMs must be a positive integer <= ${MAX_BUSY_TIMEOUT_MS}; received ${String(busyTimeoutMs)}`,
    );
  }
  return busyTimeoutMs;
}

function normalizeSafePragma(pragmaSql: string): string {
  const trimmed = pragmaSql.trim();
  const match = SAFE_PRAGMA_PATTERN.exec(trimmed);
  if (match === null || match[1] === undefined) {
    throw new Error(`Invalid SQLite PRAGMA expression: ${pragmaSql}`);
  }
  return `PRAGMA ${match[1]}`;
}

function buildManagedSqliteAdapter(
  driver: SqliteDriverKind,
  filename: string,
  rawDb: RawDatabaseLike,
): SqliteAdapter {
  let txDepth = 0;

  const prepare = <TRow extends SqliteRow = SqliteRow>(
    sql: string,
  ): SqliteStatement<TRow> => {
    const stmt = rawDb.prepare(sql);
    return {
      get(...params: SqliteValue[]): TRow | undefined {
        return normalizeRow<TRow>(stmt.get(...params));
      },
      all(...params: SqliteValue[]): TRow[] {
        return normalizeRows<TRow>(stmt.all(...params));
      },
      run(...params: SqliteValue[]): SqliteRunResult {
        const result = stmt.run(...params);
        return {
          changes: Number(result.changes),
          lastInsertRowid: result.lastInsertRowid,
        };
      },
    };
  };

  return {
    driver,
    filename,
    exec(sql: string): void {
      rawDb.exec(sql);
    },
    prepare,
    transaction<T>(fn: () => T): T {
      const depth = txDepth;
      if (depth === 0) {
        rawDb.exec("BEGIN IMMEDIATE");
        txDepth = 1;
        try {
          const value = fn();
          rawDb.exec("COMMIT");
          return value;
        } catch (error: unknown) {
          try {
            rawDb.exec("ROLLBACK");
          } catch {
            // Preserve the original failure when ROLLBACK itself errors.
          }
          throw error;
        } finally {
          txDepth = 0;
        }
      }

      const savepointName = `kveria_sp_${depth}`;
      rawDb.exec(`SAVEPOINT ${savepointName}`);
      txDepth = depth + 1;
      try {
        const value = fn();
        rawDb.exec(`RELEASE SAVEPOINT ${savepointName}`);
        return value;
      } catch (error: unknown) {
        try {
          rawDb.exec(
            `ROLLBACK TO SAVEPOINT ${savepointName}; RELEASE SAVEPOINT ${savepointName};`,
          );
        } catch {
          // Preserve the original failure when savepoint rollback errors.
        }
        throw error;
      } finally {
        txDepth = depth;
      }
    },
    pragma<T extends SqliteRow = SqliteRow>(pragmaSql: string): T[] {
      return prepare<T>(normalizeSafePragma(pragmaSql)).all();
    },
    close(): void {
      rawDb.close();
    },
  };
}

/**
 * Detects the active JavaScript runtime's built-in zero-C++ SQLite driver.
 *
 * @returns `"bun:sqlite"` under Bun and `"node:sqlite"` under Node.js.
 */
export function detectDefaultSqliteDriver(): SqliteDriverKind {
  return "Bun" in globalThis ? "bun:sqlite" : "node:sqlite";
}

/**
 * Wraps an already-opened `node:sqlite` `DatabaseSync` instance (or duck-typed
 * equivalent) in Kveria's normalized `SqliteAdapter` contract.
 *
 * @param db `DatabaseSync` instance or duck-typed mock.
 * @param filename Logical filename or `":memory:"` associated with `db`.
 * @returns Normalized `SqliteAdapter` with plain-object rows and `SAVEPOINT` nesting.
 */
export function createNodeSqliteAdapterFromDatabaseSync(
  db: NodeDatabaseSyncLike,
  filename: string,
): SqliteAdapter {
  return buildManagedSqliteAdapter("node:sqlite", filename, db);
}

/**
 * Opens a SQLite connection using the built-in `bun:sqlite` or `node:sqlite` driver.
 * Applies `PRAGMA busy_timeout` immediately after opening.
 *
 * @param options Connection path, optional driver override, read-only flag, and busy timeout.
 * @returns Initialized runtime-agnostic `SqliteAdapter`.
 * @throws {Error} If `filename` is empty, `busyTimeoutMs` is invalid, or opening fails.
 */
export async function openSqliteAdapter(
  options: SqliteOpenOptions,
): Promise<SqliteAdapter> {
  const filename = options.filename.trim();
  if (filename.length === 0) {
    throw new Error("SQLite filename must be non-empty.");
  }
  const busyTimeoutMs = validateBusyTimeoutMs(options.busyTimeoutMs);
  const driver = options.driver ?? detectDefaultSqliteDriver();

  let adapter: SqliteAdapter;
  if (driver === "bun:sqlite") {
    const mod = (await import(BUN_SQLITE_SPECIFIER)) as BunSqliteModuleLike;
    if (typeof mod.Database !== "function") {
      throw new Error(
        "Built-in bun:sqlite Database constructor is unavailable in this runtime.",
      );
    }
    const db = new mod.Database(
      filename,
      options.readonly ? { readonly: true } : { create: true },
    );
    adapter = buildManagedSqliteAdapter("bun:sqlite", filename, db);
  } else {
    const mod = (await import(NODE_SQLITE_SPECIFIER)) as NodeSqliteModuleLike;
    if (typeof mod.DatabaseSync !== "function") {
      throw new Error(
        "Built-in node:sqlite DatabaseSync constructor is unavailable in this runtime.",
      );
    }
    const db = new mod.DatabaseSync(filename, {
      readOnly: Boolean(options.readonly),
    });
    adapter = createNodeSqliteAdapterFromDatabaseSync(db, filename);
  }

  try {
    adapter.pragma(`busy_timeout = ${busyTimeoutMs}`);
    return adapter;
  } catch (error: unknown) {
    try {
      adapter.close();
    } catch {
      // Preserve initial error if close also fails.
    }
    throw error;
  }
}
