// Access to the SQLite database inside the data store. Every query takes its
// values as bindings, never inside the SQL text.
// See docs/05_development/01_coding_rules.md「5-1. 守りに関わる決まり」
import type { MailView } from "./mail-content";
import type { z } from "zod";
import { MIGRATIONS } from "./schema";

export type SqlValue = string | number | ArrayBuffer | null;
export type Row = Record<string, SqlValue>;

const SCHEMA_VERSION_KEY = "schema_version";

export class Db {
  readonly #storage: DurableObjectStorage;

  constructor(
    storage: DurableObjectStorage,
    readonly mail?: MailView,
  ) {
    this.#storage = storage;
  }

  /** Run a query and return its rows, checked against the row schema. */
  all<S extends z.ZodType>(
    schema: S,
    query: string,
    ...bindings: SqlValue[]
  ): z.output<S>[] {
    return this.#storage.sql
      .exec<Row>(query, ...bindings)
      .toArray()
      .map((row) => schema.parse(row));
  }

  /** Run a query and return its first row, or null. */
  first<S extends z.ZodType>(
    schema: S,
    query: string,
    ...bindings: SqlValue[]
  ): z.output<S> | null {
    const row = this.#storage.sql.exec<Row>(query, ...bindings).next();
    return row.done === true ? null : schema.parse(row.value);
  }

  /** Run a statement and return how many rows it wrote. */
  run(query: string, ...bindings: SqlValue[]): number {
    return this.#storage.sql.exec(query, ...bindings).rowsWritten;
  }

  /**
   * Run writes together. If the function throws, none of them are kept.
   * The function cannot wait, so it cannot call outside services or R2.
   */
  transaction<T>(fn: () => T): T {
    return this.#storage.transactionSync(fn);
  }

  /** Apply the migrations that have not been applied yet. */
  migrate(): void {
    const stored = this.#storage.kv.get(SCHEMA_VERSION_KEY);
    const applied = typeof stored === "number" ? stored : 0;
    for (let version = applied; version < MIGRATIONS.length; version++) {
      const statements = MIGRATIONS[version] ?? [];
      this.transaction(() => {
        for (const statement of statements) this.#storage.sql.exec(statement);
        this.#storage.kv.put(SCHEMA_VERSION_KEY, version + 1);
      });
    }
  }
}

/** Open the database of a data store and bring its tables up to date. */
export function openDb(storage: DurableObjectStorage): Db {
  const db = new Db(storage);
  db.migrate();
  return db;
}
