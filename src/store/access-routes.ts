// The personal store is authoritative. Keep only the HMAC and its local
// reference so revocation never needs the original session token or API key.
// See docs/04_design/02_internal/01_data_structure.md「2-1. ホスティング版での追加・変更（案）」
import { z } from "zod";
import type { CredentialId, SessionId, UserId } from "../shared/ids";
import { errorNameOf, logEvent } from "../shared/logger";
import type { Db } from "./db";
import { directory, routeHash } from "./directory";

type Binding =
  | { kind: "session"; target: SessionId }
  | { kind: "key" | "oauth"; target: CredentialId }
  | { kind: "link"; target: CredentialId; handle: string };

const PREFIX = "route:";

/** Publish only after provisioning the local credential or grant. */
export async function registerAccessRoute(
  env: Env,
  kv: SyncKvStorage,
  id: UserId,
  binding: Binding,
  value: string,
  expires: number | null = null,
) {
  const lookup = await routeHash(env, binding.kind, value);
  const key = PREFIX + lookup;
  if (kv.get(key)) throw new Error("Duplicate local route");
  kv.put(key, binding);
  await directory(env)
    .db.prepare(
      "INSERT INTO access_routes(kind,lookup,user_id,expires_at) VALUES (?,?,?,?)",
    )
    .bind(binding.kind, lookup, id, expires)
    .run();
}

/** A failed directory write must never undo a local revocation. The next
 * alarm can reconstruct the exact same deletion from the retained bindings. */
export async function pruneAccessRoutes(
  env: Env,
  id: UserId,
  db: Db,
  kv: SyncKvStorage,
  now: number,
  expire = false,
) {
  const live = new Set(
    db
      .all(
        z.object({ id: z.string() }),
        "SELECT id FROM sessions WHERE expires_at>? UNION ALL SELECT id FROM agent_credentials",
        now,
      )
      .map((row) => row.id),
  );
  const stale: [string, Binding][] = [];
  for (const [key, binding] of kv.list<Binding>({ prefix: PREFIX })) {
    if (binding.kind === "link") {
      const grant = "grant:" + binding.handle;
      if (live.has(binding.target) && kv.get(grant)) continue;
      kv.delete(grant);
    } else if (live.has(binding.target)) continue;
    stale.push([key, binding]);
  }
  try {
    const remote = directory(env).db;
    if (expire) {
      kv.delete("routes_retry");
      await remote
        .prepare("DELETE FROM access_routes WHERE user_id=? AND expires_at<=?")
        .bind(id, now)
        .run();
    }
    // Bound each batch and forget a binding only after D1 acknowledged it.
    const remove = remote.prepare(
      "DELETE FROM access_routes WHERE user_id=? AND kind=? AND lookup=?",
    );
    for (let i = 0; i < stale.length; i += 50) {
      const batch = stale.slice(i, i + 50);
      await remote.batch(
        batch.map(([key, binding]) =>
          remove.bind(id, binding.kind, key.slice(PREFIX.length)),
        ),
      );
      for (const [key] of batch) kv.delete(key);
    }
  } catch (error) {
    kv.put("routes_retry", now + 60000);
    logEvent("scheduled_failed", { error_name: errorNameOf(error) });
  }
}
