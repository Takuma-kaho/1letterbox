import { directory } from "./directory";
import {
  importSecretKey,
  encryptSecret,
  decryptSecret,
  signHmacHex,
} from "../shared/crypto";
import { UserId, randomPart, newId } from "../shared/ids";
import { Plan, planLimits, type Identity } from "../shared/contract";
import { systemClock } from "../shared/clock";
import { z } from "zod";

export async function identityKey(env: Env, identity: Identity) {
  return signHmacHex(
    directory(env).route,
    `identity:${identity.provider}:${identity.subject}`,
  );
}
const Account = z.object({
  user_id: UserId,
  accepted_at: z.number(),
  plan: Plan,
});
export async function findIdentity(env: Env, key: string) {
  const row = await directory(env)
    .db.prepare(
      "SELECT user_id,accepted_at,plan FROM identities WHERE lookup=?",
    )
    .bind(key)
    .first();
  return row ? Account.parse(row) : null;
}
// The first accepted registration owns the ID even when an earlier response was lost.
export async function reserveIdentity(env: Env, key: string, plan: Plan) {
  if (plan !== "free" && env.HOSTED_TEST_PLANS !== "enabled")
    throw Error("Billing is unavailable");
  const db = directory(env).db;
  const now = systemClock.now();
  await db
    .prepare("INSERT OR IGNORE INTO identities VALUES(?,?,?,?,?)")
    .bind(key, newId(UserId), now, "web-v1", plan)
    .run();
  const record = await findIdentity(env, key);
  if (!record) throw Error("Unregistered identity");
  await db
    .prepare(
      "INSERT OR IGNORE INTO accounts(user_id,status,limits_json) VALUES(?,'active',?)",
    )
    .bind(
      record.user_id,
      JSON.stringify(planLimits(record.plan, record.accepted_at)),
    )
    .run();
  return record;
}
// Only called inside the personal store's serialized first-user creation.
export async function confirmEnrollment(
  env: Env,
  id: UserId,
  plan: Plan,
  accepted: number,
) {
  const db = directory(env).db;
  const changes = await db.batch([
    db
      .prepare(
        "UPDATE identities SET plan=?,accepted_at=? WHERE user_id=? AND EXISTS (SELECT 1 FROM accounts WHERE user_id=? AND status='active')",
      )
      .bind(plan, accepted, id, id),
    db
      .prepare(
        "UPDATE accounts SET limits_json=? WHERE user_id=? AND status='active' AND EXISTS (SELECT 1 FROM identities WHERE user_id=?)",
      )
      .bind(JSON.stringify(planLimits(plan, accepted)), id, id),
  ]);
  if (changes.some((result) => result.meta.changes !== 1))
    throw Error("Inactive registration");
}

export async function rate(
  env: Env,
  scope: string,
  max: number,
  seconds: number,
) {
  const { db, route } = directory(env),
    now = systemClock.now();
  const bucket = await signHmacHex(
    route,
    "limit:" + scope + ":" + Math.floor(now / (seconds * 1000)),
  );
  const n = await db
    .prepare(
      "INSERT INTO auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts",
    )
    .bind(bucket, now + seconds * 1000)
    .first<number>("attempts");
  return n !== null && n <= max;
}
export async function stage(env: Env, step: unknown) {
  const { db, wrap } = directory(env),
    token = randomPart(48),
    now = systemClock.now();
  const key = await signHmacHex(directory(env).route, "step:" + token);
  const bytes = await encryptSecret(
    await importSecretKey(wrap),
    JSON.stringify(step),
    "step:" + key,
  );
  await db
    .prepare("INSERT INTO auth_steps VALUES(?,?,?)")
    .bind(key, btoa(String.fromCharCode(...bytes)), now + 600000)
    .run();
  return token;
}
// Claim the old step before delivery. Only a failed sender can restore it,
// with its original deadline and ciphertext, for another attempt.
export async function withDeliveryStep<T>(
  env: Env,
  token: string,
  deliver: () => Promise<T>,
) {
  const { db, route } = directory(env);
  const key = await signHmacHex(route, "step:" + token);
  const row = await db
    .prepare(
      "DELETE FROM auth_steps WHERE lookup=? AND expires_at>? RETURNING payload,expires_at",
    )
    .bind(key, systemClock.now())
    .first<{ payload: string; expires_at: number }>();
  if (!row) throw Error("Expired");
  try {
    return await deliver();
  } catch (error) {
    if (row.expires_at > systemClock.now())
      await db
        .prepare("INSERT OR IGNORE INTO auth_steps VALUES(?,?,?)")
        .bind(key, row.payload, row.expires_at)
        .run();
    throw error;
  }
}

export async function purgeSteps(env: Env) {
  const { db } = directory(env),
    now = systemClock.now();
  await db.batch([
    db.prepare("DELETE FROM auth_steps WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM auth_limits WHERE expires_at<=?").bind(now),
  ]);
}
export async function readStep(
  env: Env,
  token: string,
  consume: boolean,
): Promise<unknown> {
  const { db, wrap, route } = directory(env);
  const key = await signHmacHex(route, "step:" + token);
  const data = await db
    .prepare(
      consume
        ? "DELETE FROM auth_steps WHERE lookup=? AND expires_at>? RETURNING payload"
        : "SELECT payload FROM auth_steps WHERE lookup=? AND expires_at>?",
    )
    .bind(key, systemClock.now())
    .first<string>("payload");
  if (!data) return null;
  return JSON.parse(
    await decryptSecret(
      await importSecretKey(wrap),
      Uint8Array.from(atob(data), (v) => v.charCodeAt(0)),
      "step:" + key,
    ),
  );
}
