import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { openDb, type Db } from "../../src/store/db";
import { randomPart } from "../../src/shared/ids";

/** Run a function with the database of a new, empty data store. */
export function withDb<T>(fn: (db: Db) => T | Promise<T>): Promise<T> {
  const stub = env.DATA_STORE.getByName(`test-${randomPart(12)}`);
  return runInDurableObject(stub, (_instance, state) =>
    fn(openDb(state.storage)),
  );
}
