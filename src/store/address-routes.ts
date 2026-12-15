// The outbox is changed in the same transaction as the address. D1 may fail
// independently; retrying publication cannot reactivate a retired recipient.
import { z } from "zod";
import { addressExists } from "./addresses";
import type { Db } from "./db";
import { directory, routeHash } from "./directory";
import type { UserId } from "../shared/ids";

export function installAddressOutbox(db: Db) {
  db.run(
    "CREATE TABLE IF NOT EXISTS recipient_changes (id TEXT PRIMARY KEY, retired INTEGER NOT NULL)",
  );
  db.run(`CREATE TRIGGER IF NOT EXISTS issue_recipient AFTER INSERT ON addresses
 WHEN NEW.kind='dedicated' BEGIN INSERT INTO recipient_changes VALUES(NEW.id,0); END`);
  db.run(`CREATE TRIGGER IF NOT EXISTS retire_recipient AFTER UPDATE OF status ON addresses
 WHEN NEW.kind='dedicated' AND NEW.status='deleted' BEGIN INSERT INTO recipient_changes VALUES(NEW.id,1)
 ON CONFLICT(id) DO UPDATE SET retired=1; END`);
}

/** Claim the unique index before the local transaction. Only an unused
 * candidate may be released. A deleted address still has a local row. */
export async function claimRecipient(env: Env, owner: UserId, address: string) {
  const lookup = await routeHash(env, "recipient", address);
  return !!(await directory(env)
    .db.prepare(
      "INSERT OR IGNORE INTO address_routes VALUES(?,?,'reserved') RETURNING lookup",
    )
    .bind(lookup, owner)
    .first());
}
export async function releaseCandidate(
  db: Db,
  env: Env,
  owner: UserId,
  address: string,
) {
  if (addressExists(db, address)) return;
  const lookup = await routeHash(env, "recipient", address);
  await directory(env)
    .db.prepare(
      "DELETE FROM address_routes WHERE lookup=? AND user_id=? AND status='reserved'",
    )
    .bind(lookup, owner)
    .run();
}
export async function unused(env: Env, address: string) {
  const lookup = await routeHash(env, "recipient", address);
  return !(await directory(env)
    .db.prepare("SELECT 1 FROM address_routes WHERE lookup=?")
    .bind(lookup)
    .first());
}

// Serialize this flush in the owning object, including retries. Never publish from a stale snapshot.
export async function publishAddresses(db: Db, env: Env, owner: UserId) {
  const rows = db.all(
    z.object({ id: z.string(), address: z.string(), retired: z.number() }),
    "SELECT c.id,a.address,c.retired FROM recipient_changes c JOIN addresses a ON a.id=c.id",
  );
  for (const row of rows) {
    const lookup = await routeHash(env, "recipient", row.address.toLowerCase());
    const target = directory(env).db;
    const state = row.retired ? "reserved" : "active";
    const stored = await target
      .prepare(
        `INSERT INTO address_routes VALUES(?,?,?)
 ON CONFLICT(lookup) DO UPDATE SET status=excluded.status
 WHERE address_routes.user_id=excluded.user_id RETURNING status`,
      )
      .bind(lookup, owner, state)
      .first<string>("status");
    if (stored !== state) throw Error("Unavailable recipient");
    db.run(
      "DELETE FROM recipient_changes WHERE id=? AND retired=?",
      row.id,
      row.retired,
    );
  }
}
