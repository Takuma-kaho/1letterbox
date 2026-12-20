import { sha256Hex } from "../../shared/crypto";
import { getDataStore, tenantOf } from "../../store/data-store";
// Authenticated entry points for already provisioned hosted accounts.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import { systemClock } from "../../shared/clock";
import { edition } from "../../shared/tenant";
import { resolveRoute } from "../../store/directory";
import type { McpCredential } from "../core/run-operation";
import { isLoggedIn } from "./login";

/** The browser cannot select an account by sending its user ID. */
export async function sessionRoute(
  env: Env,
  token: string | null,
): Promise<Env | null> {
  if (edition(env) === "self-hosted") return env;
  const scoped = await resolveRoute(env, "session", token, systemClock.now());
  if (!scoped || !(await isLoggedIn(scoped, token))) return null;
  return scoped;
}

/** A client ID can be shared by many users. Only a connection can select a store. */
export async function agentRoute(
  env: Env,
  credential: McpCredential | null,
): Promise<Env | null> {
  if (edition(env) === "self-hosted") return env;
  if (!credential) return null;
  if (credential.method === "key")
    return resolveRoute(env, "key", credential.key, systemClock.now());
  if (!("credential_id" in credential)) return null;
  return resolveRoute(
    env,
    "oauth",
    credential.credential_id,
    systemClock.now(),
  );
}

// Read a browser login without extending its expiry just to display the picker.
export async function noticeKey(scoped: Env) {
  const tenant = tenantOf(scoped);
  if (tenant.edition !== "hosted") throw Error("Expected hosted account");
  return sha256Hex("notice:" + tenant.user_id);
}
export async function sessionTag(token: string) {
  return (await sha256Hex("browser-slot:" + token)).slice(0, 32);
}

export async function lookupBrowser(env: Env, token: string) {
  const scoped = await resolveRoute(env, "session", token, systemClock.now());
  if (!scoped) return null;
  const store = getDataStore(scoped);
  const owner = tenantOf(scoped);
  if (owner.edition !== "hosted") return null;
  const identity = await store.browserIdentity(token);
  if (!identity) return null;
  const { delivery, ...profile } = identity;
  return {
    token,
    store,
    owner: owner.user_id,
    profile,
    delivery,
    slot: await sessionTag(token),
  };
}
