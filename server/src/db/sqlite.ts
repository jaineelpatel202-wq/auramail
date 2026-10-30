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

/**
 * Compiled statements held by SQL text.
 *
 * `prepare` reads as free but compiles the SQL every call, and almost every call site here prepares inline.
 * Drawing one page of conversations asked SQLite to compile 253 statements — the label lookup alone runs once
 * per message, twice over. Compiling costs several times more than running these (all of them indexed lookups
 * over a few rows), so the cache is most of the cost of a page, not a trim.
 *
 * Bounded because some SQL is built per call: `IN (?, ?, …)` takes its placeholder count from the page, so the
 * text varies and an unbounded map would hold a statement per distinct shape for the life of the process.
 * The least recently prepared is dropped on overflow; node:sqlite has no finalize, so GC reclaims it.
 */
const CACHE_MAX = 512;

export class Statement<P extends unknown[] = unknown[], R = unknown> {
  #pluck = false;

  constructor(
    private readonly stmt: StatementSync,
    private readonly fresh: () => StatementSync,
  ) {}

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

  /**
   * Walks its own statement, never the cached one: `run`/`get`/`all` finish before they return, but an
   * iteration stays open for as long as the caller walks it, and two walks of one statement would collide.
   */
  *iterate(...params: P): Generator<R> {
    for (const row of this.fresh().iterate(...(params as SQLInputValue[]))) yield this.#shape(row);
  }

  #shape(row: Record<string, unknown>): R {
    return (this.#pluck ? Object.values(row)[0] : row) as R;
  }
}

export class Database {
  readonly #db: DatabaseSync;
  readonly #cache = new Map<string, StatementSync>();
  #depth = 0;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
  }

  exec(sql: string): void {
    this.#db.exec(sql);
  }

  prepare<P extends unknown[] | {} = unknown[], R = unknown>(sql: string): Statement<P extends unknown[] ? P : [P], R> {
    let stmt = this.#cache.get(sql);
    if (stmt) {
      this.#cache.delete(sql); // re-inserted below, so eviction drops the least recently prepared
    } else {
      stmt = this.#db.prepare(sql);
      if (this.#cache.size >= CACHE_MAX) this.#cache.delete(this.#cache.keys().next().value!);
    }
    this.#cache.set(sql, stmt);
    // A new wrapper per call, so one call site's `pluck()` cannot reshape another's rows.
    return new Statement(stmt, () => this.#db.prepare(sql));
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
    this.#cache.clear();
    this.#db.close();
  }
}
