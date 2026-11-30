// The data store: one Durable Object (SQLite) that holds every table.
// Operations run inside it, so writes across tables can be done in one
// transaction, and calls that wait for a code or an approval wait here.
// See docs/04_design/02_internal/00_internal_design.md「2-2. データの置き場を1つにする理由」
import { DurableObject } from "cloudflare:workers";
import { openDb, type Db } from "./db";

/** The name of the single data store. There is one user, so one store. */
const STORE_NAME = "main";

export class DataStore extends DurableObject<Env> {
  protected readonly db: Db;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = openDb(ctx.storage);
  }
}

/**
 * The stub of the data store, for code running outside it. Its type comes
 * from the class bound in wrangler.jsonc, so it has the methods that
 * worker.ts adds.
 */
export function getDataStore(env: Env) {
  return env.DATA_STORE.getByName(STORE_NAME);
}
