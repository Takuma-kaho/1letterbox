// The outbox is changed in the same transaction as the address. D1 may fail
// independently; retrying publication cannot reactivate a retired recipient.
import { z } from "zod";
import { sha256Hex } from "../shared/crypto";
import { addressExists, isRetiredAddress } from "./addresses";
import type { Db } from "./db";
import { directory, routeHash } from "./directory";
import type { UserId } from "../shared/ids";

export function installAddressOutbox(db: Db) {
  db.run(
    "CREATE TABLE IF NOT EXISTS recipient_changes (id TEXT PRIMARY KEY, retired INTEGER NOT NULL)",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS recipient_releases (lookup TEXT PRIMARY KEY)",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS forwarding_changes(address TEXT PRIMARY KEY, retired INTEGER NOT NULL)",
  );
  db.run(`CREATE TRIGGER IF NOT EXISTS start_forwarding AFTER INSERT ON mail_connections
   BEGIN INSERT INTO forwarding_changes VALUES(NEW.forward_address,0); END`);
  db.run(`CREATE TRIGGER IF NOT EXISTS end_forwarding AFTER UPDATE ON mail_connections
   WHEN OLD.forward_address<>NEW.forward_address OR (OLD.status<>'disconnected' AND NEW.status='disconnected')
   BEGIN INSERT INTO forwarding_changes VALUES(OLD.forward_address,1)
   ON CONFLICT(address) DO UPDATE SET retired=1; END`);
  db.run(`CREATE TRIGGER IF NOT EXISTS replace_forwarding AFTER UPDATE ON mail_connections
   WHEN OLD.forward_address<>NEW.forward_address
   BEGIN INSERT INTO forwarding_changes VALUES(NEW.forward_address,0); END`);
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
      "INSERT OR IGNORE INTO address_routes SELECT ?1,?2,'reserved' WHERE NOT EXISTS(SELECT 1 FROM retired_recipients WHERE lookup=?1) RETURNING lookup",
    )
    .bind(lookup, owner)
    .first());
}
// Persist only the lookup hash of an unused reservation. Do not enqueue
// a recipient that has ever been issued, even if publication is pending.
export async function releaseCandidates(
  db: Db,
  env: Env,
  owner: UserId,
  candidate?: string,
) {
  if (
    candidate &&
    !addressExists(db, candidate) &&
    !db.first(
      z.object({ ok: z.number() }),
      "SELECT 1 ok FROM mail_connections WHERE forward_address=? UNION ALL SELECT 1 FROM forwarding_changes WHERE address=? LIMIT 1",
      candidate,
      candidate,
    ) &&
    !isRetiredAddress(db, await sha256Hex(candidate))
  ) {
    const lookup = await routeHash(env, "recipient", candidate);
    db.run("INSERT OR IGNORE INTO recipient_releases VALUES(?)", lookup);
  }
  const rows = db.all(
    z.object({ lookup: z.string() }),
    "SELECT lookup FROM recipient_releases LIMIT 51",
  );
  if (!rows.length) return true;
  const batch = rows.slice(0, 50);
  const target = directory(env).db;
  const remove = target.prepare(
    "DELETE FROM address_routes WHERE lookup=? AND user_id=? AND status='reserved'",
  );
  await target.batch(batch.map(({ lookup }) => remove.bind(lookup, owner)));
  db.transaction(() => {
    for (const { lookup } of batch)
      db.run("DELETE FROM recipient_releases WHERE lookup=?", lookup);
  });
  return rows.length === batch.length;
}
export async function unused(env: Env, address: string) {
  const lookup = await routeHash(env, "recipient", address);
  return !(await directory(env)
    .db.prepare(
      "SELECT 1 FROM address_routes WHERE lookup=?1 UNION ALL SELECT 1 FROM retired_recipients WHERE lookup=?1",
    )
    .bind(lookup)
    .first());
}

// Serialize this flush in the owning object, including retries. Never publish from a stale snapshot.
export async function publishAddresses(db: Db, env: Env, owner: UserId) {
  for (const row of db.all(
    z.object({ address: z.string(), retired: z.number() }),
    "SELECT address,retired FROM forwarding_changes ORDER BY retired DESC",
  )) {
    const lookup = await routeHash(env, "recipient", row.address);
    const changed = await directory(env)
      .db.prepare(
        "UPDATE address_routes SET status=? WHERE lookup=? AND user_id=? RETURNING lookup",
      )
      .bind(row.retired ? "reserved" : "active", lookup, owner)
      .first();
    if (!changed) throw Error("Unclaimed forwarding address");
    db.run(
      "DELETE FROM forwarding_changes WHERE address=? AND retired=?",
      row.address,
      row.retired,
    );
  }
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
