// The hosted directory routes a verified credential to one existing store.
// No plaintext credentials, message data or file paths are indexed here.
// See docs/04_design/02_internal/01_data_structure.md「2-1. ホスティング版での追加・変更（案）」
import { signHmacHex } from "../shared/crypto";
import { UserId } from "../shared/ids";
import { edition } from "../shared/tenant";
import { openPersonalStore } from "./data-store";

export type RouteKind = "session" | "key" | "oauth" | "link" | "recipient";

/** Explicit hosted bindings. Missing or reused secrets close the route. */
export function directory(env: Env) {
  const {
    HOSTED_DB: db,
    HOSTED_ROUTE_KEY: route,
    HOSTED_LINK_KEY: link,
    HOSTED_WRAP_KEY: wrap,
  } = env;
  if (
    edition(env) !== "hosted" ||
    !db ||
    !route ||
    !link ||
    !wrap ||
    new Set([route, link, wrap]).size !== 3 ||
    [route, link, wrap].some(
      (key) => atob(key).length !== 32 || btoa(atob(key)) !== key,
    )
  ) {
    throw new Error("Invalid hosted bindings");
  }
  return { db, route, link, wrap };
}

/** Separate key spaces even if two kinds of credential have the same text. */
export function routeHash(
  env: Env,
  kind: RouteKind,
  value: string,
): Promise<string> {
  return signHmacHex(directory(env).route, `route:${kind}:${value}`);
}

/** Resolve an active route. A second check inside the selected store is mandatory. */
export async function resolveRoute(
  env: Env,
  kind: RouteKind,
  value: string | null,
  now: number,
): Promise<Env | null> {
  if (edition(env) === "self-hosted") return env;
  if (!value) return null;
  const { db } = directory(env);
  const row = await db
    .prepare(
      "SELECT a.user_id FROM access_routes r JOIN accounts a ON a.user_id=r.user_id WHERE r.kind=? AND r.lookup=? AND a.status='active' AND (r.expires_at IS NULL OR r.expires_at>?)",
    )
    .bind(kind, await routeHash(env, kind, value), now)
    .first();
  if (!row) return null;
  const id = UserId.safeParse(row.user_id);
  return id.success ? openPersonalStore(env, id.data) : null;
}

/** Never route by the message's To header. */
export async function recipientRoute(
  env: Env,
  address: string,
): Promise<Env | null> {
  if (edition(env) === "self-hosted") return env;
  const id = await recipientOwner(env, address);
  return id ? openPersonalStore(env, id) : null;
}

/** Recheck a queued recipient without calling back into the same object. */
export async function recipientOwner(env: Env, address: string) {
  const { db } = directory(env);
  const lookup = await routeHash(
    env,
    "recipient",
    address.trim().toLowerCase(),
  );
  const row = await db
    .prepare(
      "SELECT r.user_id FROM address_routes r JOIN accounts a ON a.user_id=r.user_id WHERE r.lookup=? AND r.status='active' AND a.status='active'",
    )
    .bind(lookup)
    .first();
  const user = UserId.safeParse(row?.user_id);
  return user.success ? user.data : null;
}

/** Expiry continues during suspension, but delivery requires an active account. */
export async function accountStatus(env: Env, id: UserId) {
  return directory(env)
    .db.prepare("SELECT status FROM accounts WHERE user_id=?")
    .bind(id)
    .first<string>("status");
}

export async function activeAccount(env: Env, id: UserId) {
  return (await accountStatus(env, id)) === "active";
}
