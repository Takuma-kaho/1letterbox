import { planPaused, releasePause } from "../../store/plan-pauses";
import { upcomingExpiry, applyRetention } from "../../store/retention";
import { billing, reflect, type Snapshot } from "./billing";
import { z } from "zod";
import { systemClock } from "../../shared/clock";
import { Plan, planLimits, nextCycle } from "../../shared/contract";
import { decryptSecret, importSecretKey, sha256Hex } from "../../shared/crypto";
import { type UserId } from "../../shared/ids";
import { directory } from "../../store/directory";
import { accountLimits } from "../../store/limits";
import { dedicatedUsage } from "../../store/send-budget";
import { listAgents } from "../../store/agents";
import { listNonDeletedAddresses } from "../../store/addresses";
import { listMailConnections } from "../../store/mail-connections";
import { personalKey } from "../../store/personal-key";
import { findSessionByTokenHash } from "../../store/sessions";
import { getDataStore } from "../../store/data-store";
import type { RouteStore } from "../../store/access-routes";
import { device } from "../auth/device";
import { sessionRoute } from "../auth/route";

const Keep = z.object({
  agents: z.array(z.string()).max(2),
  addresses: z.array(z.string()).max(5),
  connections: z.array(z.string()).max(1),
});
const Change = z.strictObject({
  from: Plan,
  to: Plan.nullable(),
  confirmed: z.literal(true),
  keep: Keep.optional(),
});
const Pending = z.object({ plan: Plan, at: z.number(), keep: Keep.nullable() });
export { nextCycle };
function validateKeep(rows: { id: string }[], keep: string[], max: number) {
  if (
    new Set(keep).size !== keep.length ||
    keep.length !== Math.min(rows.length, max) ||
    keep.some((id) => !rows.some((a) => a.id === id))
  )
    throw Error("Review the selected items");
}
async function readSubscription(
  env: Env,
  owner: UserId,
  { db, kv }: RouteStore,
  session: string,
) {
  const now = systemClock.now();
  const loggedIn = findSessionByTokenHash(db, await sha256Hex(session));
  if (!loggedIn || loggedIn.expires_at <= now) throw Error("Expired session");
  const d1 = directory(env).db;
  const current = await accountLimits(
    env,
    { edition: "hosted", user_id: owner },
    now,
  );
  if (current?.edition !== "hosted") throw Error("Account unavailable");
  const plan = Plan.parse(
    await d1
      .prepare("SELECT plan FROM identities WHERE user_id=?")
      .bind(owner)
      .first("plan"),
  );
  if ((plan === "free") !== (current.limits.plan === "free"))
    throw Error("Contract mismatch");
  const agents = listAgents(db)
    .filter((a) => a.status !== "revoked")
    .map((a) => ({ id: a.id, label: a.name, paused: planPaused(db, a.id) }));
  const addresses = listNonDeletedAddresses(db)
    .filter((a) => a.kind === "dedicated")
    .map((a) => ({ id: a.id, label: a.address, paused: planPaused(db, a.id) }));
  const connections = listMailConnections(db)
    .filter((a) => a.status !== "disconnected")
    .map((a) => ({
      id: a.id,
      label: a.address,
      paused: planPaused(db, a.address_id),
      ready: a.status === "connected" || a.send_status === "connected",
    }));
  const sends = dedicatedUsage(db, now);
  const contract = kv.get<Snapshot>("billing");
  const renewal =
    contract?.renewal ??
    (plan === "free"
      ? null
      : nextCycle(current.limits.effective_at, plan === "year", now));
  const test =
    env.HOSTED_TEST_PLANS === "enabled" &&
    !env.BILLING &&
    !kv.get("billing-linked") &&
    !contract;
  const contact = kv.get<Uint8Array>("contact");
  if (!contact) throw Error("Missing contact");
  const key = await importSecretKey(await personalKey(kv, env, owner));
  const email = await decryptSecret(key, contact, "contact:" + owner);
  const pending = Pending.nullable().parse(kv.get("next-plan") ?? null);
  return {
    plan,
    renewal,
    pending,
    test,
    billing: !!env.BILLING && !test,
    paymentAction: contract?.paymentAction ?? false,
    processing: contract?.processing ?? false,
    agents,
    addresses,
    connections,
    sends,
    expiry: upcomingExpiry(db, now),
    email,
    provider: kv.get<string>("provider"),
    passkey: !!device(kv),
    limits: current.limits,
  };
}
export async function subscription(
  env: Env,
  owner: UserId,
  store: RouteStore,
  session: string,
  change: unknown,
) {
  const state = await readSubscription(env, owner, store, session);
  if (env.BILLING) store.kv.put("billing-linked", true);
  const requested = z
    .strictObject({
      details: z.literal(true),
      history: z.literal(true).optional(),
    })
    .safeParse(change);
  if (state.billing && requested.success) {
    const { details } = await billing(env, owner, "details");
    if (!details) throw Error("Payment details unavailable");
    // Older tabs only accept date and amount.
    return {
      card: details.card,
      invoices: requested.data.history
        ? details.invoices
        : (details.invoices?.map(({ at, cents }) => ({ at, cents })) ?? null),
    };
  }
  if (change === undefined) {
    if (!state.billing) return state;
    try {
      const { snapshot, hasCustomer } = await billing(env, owner, "read");
      if (!snapshot) throw Error("No contract");
      await reflect(env, owner, store, snapshot);
      return {
        ...(await readSubscription(env, owner, store, session)),
        hasCustomer,
      };
    } catch {
      return { ...state, stale: true };
    }
  }
  if (
    state.billing &&
    z.strictObject({ portal: z.literal(true) }).safeParse(change).success
  )
    return { ...state, url: (await billing(env, owner, "portal")).url };
  const { plan, test, renewal, agents, addresses, connections } = state;
  const { kv, db } = store,
    now = systemClock.now(),
    d1 = directory(env).db;

  const resume = z.strictObject({ resume: z.string() }).safeParse(change);
  if (resume.success) {
    if (plan === "free") throw Error("Upgrade required");
    const id = resume.data.resume;
    const conn = listMailConnections(db).find(
      (a) => a.id === id && a.status !== "disconnected",
    );
    if (!conn && ![...agents, ...addresses].some((a) => a.id === id))
      throw Error("Unknown item");
    releasePause(db, conn?.address_id ?? id);
    return readSubscription(env, owner, store, session);
  }
  const { from, to, keep } = Change.parse(change);
  if ((!test && !state.billing) || from !== plan || to === plan)
    throw Error("Change unavailable");
  if (state.billing) {
    if (to === "free") {
      if (!keep) throw Error("Selection required");
      validateKeep(agents, keep.agents, 2);
      validateKeep(addresses, keep.addresses, 5);
      validateKeep(connections, keep.connections, 1);
      kv.put("keep-plan", keep);
    }
    const result = await billing(
      env,
      owner,
      plan === "free" ? "checkout" : "change",
      from,
      to,
    );
    if (result.snapshot) await reflect(env, owner, store, result.snapshot);
    return {
      ...(await readSubscription(env, owner, store, session)),
      url: result.url,
    };
  }
  if (to === null) kv.delete("next-plan");
  else if (plan === "free") {
    await d1.batch([
      d1
        .prepare("UPDATE identities SET plan=? WHERE user_id=?")
        .bind(to, owner),
      d1
        .prepare("UPDATE accounts SET limits_json=? WHERE user_id=?")
        .bind(JSON.stringify(planLimits(to, now)), owner),
    ]);
    applyRetention(db, planLimits(to, now).retention_days, now, true);
    kv.delete("next-plan");
  } else {
    if (to === "free") {
      if (!keep) throw Error("Selection required");
      validateKeep(agents, keep.agents, 2);
      validateKeep(addresses, keep.addresses, 5);
      validateKeep(connections, keep.connections, 1);
    }
    kv.put("next-plan", {
      plan: to,
      at: renewal,
      keep: to === "free" ? keep : null,
    });
  }
  return readSubscription(env, owner, { db, kv }, session);
}
export async function accountInfo(
  env: Env,
  session: string | null,
  change?: unknown,
) {
  const scoped = await sessionRoute(env, session);
  if (!scoped || !session) return null;
  return getDataStore(scoped).subscription(session, change);
}
