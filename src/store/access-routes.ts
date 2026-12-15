// The personal store is authoritative. Keep only the HMAC and its local
// reference so revocation never needs the original session token or API key.
// See docs/04_design/02_internal/01_data_structure.md「2-1. ホスティング版での追加・変更（案）」
import { z } from "zod";
import { systemClock } from "../shared/clock";
import { sha256Hex } from "../shared/crypto";
import {
  AgentId,
  AttachmentId,
  CredentialId,
  type SessionId,
  type UserId,
} from "../shared/ids";
import { errorNameOf, logEvent } from "../shared/logger";
import {
  findCredentialByKeyHash,
  findOauthCredential,
} from "./agent-credentials";
import { findAgent } from "./agents";
import { findSessionByTokenHash } from "./sessions";
import { getUser } from "./users";
import type { Db } from "./db";
import { directory, routeHash } from "./directory";

type Binding =
  | { kind: "session"; target: SessionId }
  | { kind: "key" | "oauth"; target: CredentialId }
  | { kind: "link"; target: CredentialId; handle: string };

const PREFIX = "route:";
export type RouteStore = { db: Db; kv: SyncKvStorage };
type Registration = Binding & { owner: UserId; expires: number | null };

export const Grant = z.object({
  attachment: AttachmentId,
  credential: CredentialId,
  agent: AgentId,
  expires: z.number().int(),
});

/** Publication and download require the same live connection. */
export function activeGrant(
  { db, kv }: RouteStore,
  handle: string,
  now: number,
) {
  const parsed = Grant.safeParse(kv.get("grant:" + handle));
  if (!parsed.success || parsed.data.expires <= now) return null;
  const { agent, credential } = parsed.data;
  if (
    !db.first(
      z.object({ id: CredentialId }),
      "SELECT id FROM agent_credentials WHERE id=? AND agent_id=?",
      credential,
      agent,
    ) ||
    findAgent(db, agent)?.status !== "active"
  )
    return null;
  return parsed.data;
}

// A retry can arrive after revocation. The retained cleanup reference alone
// cannot authorize publication of a deleted session, credential or grant.
function issued(
  { db, kv }: RouteStore,
  binding: Binding,
  reference: string,
  expires: number | null,
) {
  switch (binding.kind) {
    case "session": {
      const session = findSessionByTokenHash(db, reference);
      return (
        expires === null &&
        session?.id === binding.target &&
        session.expires_at > systemClock.now()
      );
    }
    case "key":
      return findCredentialByKeyHash(db, reference)?.id === binding.target;
    case "oauth":
      return (
        reference === binding.target &&
        findOauthCredential(db, binding.target) !== null
      );
    case "link": {
      const grant = activeGrant({ db, kv }, binding.handle, systemClock.now());
      return (
        reference === binding.handle &&
        grant?.credential === binding.target &&
        grant.expires === expires
      );
    }
  }
}

/** Publish only after provisioning the local credential or grant. */
export async function registerAccessRoute(
  env: Env,
  store: RouteStore,
  id: UserId,
  binding: Binding,
  value: string,
  expires: number | null = null,
) {
  const lookup = await routeHash(env, binding.kind, value);
  const reference =
    binding.kind === "key" || binding.kind === "session"
      ? await sha256Hex(value)
      : value;
  const { db, kv } = store;
  const key = PREFIX + lookup;
  const prior = kv.get<Registration>(key);
  if (
    prior &&
    (prior.owner !== id ||
      prior.kind !== binding.kind ||
      prior.target !== binding.target ||
      prior.expires !== expires ||
      (prior.kind === "link" &&
        binding.kind === "link" &&
        prior.handle !== binding.handle))
  )
    throw new Error("Duplicate local route");
  if (getUser(db)?.id !== id || !issued(store, binding, reference, expires))
    throw new Error("Missing local issuance");

  // Keep the local reference on an uncertain write. Only a matching retry
  // may acknowledge an existing row, never change its owner or deadline.
  if (!prior) kv.put<Registration>(key, { ...binding, owner: id, expires });
  const remote = directory(env).db;
  const result = await remote
    .prepare(
      "INSERT INTO access_routes(kind,lookup,user_id,expires_at) VALUES (?,?,?,?) ON CONFLICT(kind,lookup) DO NOTHING",
    )
    .bind(binding.kind, lookup, id, expires)
    .run();
  if (!result.meta.changes) {
    if (!prior) {
      kv.delete(key);
      throw new Error("Duplicate directory route");
    }
    const same = await remote
      .prepare(
        "SELECT 1 FROM access_routes WHERE kind=? AND lookup=? AND user_id=? AND expires_at IS ?",
      )
      .bind(binding.kind, lookup, id, expires)
      .first();
    if (!same) throw new Error("Conflicting directory route");
  }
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
    if (binding.kind === "session") kv.delete("trusted:" + binding.target);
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
