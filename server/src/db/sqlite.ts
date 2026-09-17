import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

/**
 * Small better-sqlite3-style API over Node's built-in `node:sqlite`.
 * No native addon to compile, so installs work on hosts without a C++ toolchain
 * or a recent glibc (e.g. Hostinger web hosting).
 */

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export class Statement<P extends unknown[] = unknown[], R = unknown> {
  #pluck = false;

  constructor(private readonly stmt: StatementSync) {}

  /** Return only the first column of each row. */
  pluck(): Statement<P, unknown> {
    this.#pluck = true;
    return this;
  }

  run(...params: P): RunResult {
    const { changes, lastInsertRowid } = this.stmt.run(...(params as SQLInputValue[]));
    return { changes: Number(changes), lastInsertRowid };
  }

  get(...params: P): R | undefined {
    const row = this.stmt.get(...(params as SQLInputValue[]));
    return row === undefined ? undefined : this.#shape(row);
  }

  all(...params: P): R[] {
    return this.stmt.all(...(params as SQLInputValue[])).map((row) => this.#shape(row));
  }

  *iterate(...params: P): Generator<R> {
    for (const row of this.stmt.iterate(...(params as SQLInputValue[]))) yield this.#shape(row);
  }

  #shape(row: Record<string, unknown>): R {
    return (this.#pluck ? Object.values(row)[0] : row) as R;
  }
}

export class Database {
  readonly #db: DatabaseSync;
  #depth = 0;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
  }

  exec(sql: string): void {
    this.#db.exec(sql);
  }

  prepare<P extends unknown[] | {} = unknown[], R = unknown>(sql: string): Statement<P extends unknown[] ? P : [P], R> {
    return new Statement(this.#db.prepare(sql));
  }

  /** Run a synchronous fn in a transaction; nested calls become savepoints. Rolls back if fn throws. */
  transaction<T>(fn: () => T): T {
    const savepoint = this.#depth > 0 ? `sp${this.#depth}` : null;
    this.#db.exec(savepoint ? `SAVEPOINT ${savepoint}` : 'BEGIN');
    this.#depth++;
    try {
      const result = fn();
      this.#db.exec(savepoint ? `RELEASE ${savepoint}` : 'COMMIT');
      return result;
    } catch (err) {
      try {
        this.#db.exec(savepoint ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : 'ROLLBACK');
      } catch {
        /* SQLite may already have rolled back */
      }
      throw err;
    } finally {
      this.#depth--;
    }
  }

  close(): void {
    this.#db.close();
  }
}
