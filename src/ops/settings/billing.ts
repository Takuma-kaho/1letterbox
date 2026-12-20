// Only a private service binding can deliver a verified contract snapshot.
// Version ordering is assigned after live reconciliation, never by webhook time.
import { z } from "zod";
import { Plan, planLimits, PaymentSummary } from "../../shared/contract";
import { UserId } from "../../shared/ids";
import { systemClock } from "../../shared/clock";
import { directory } from "../../store/directory";
import type { RouteStore } from "../../store/access-routes";
import { cancelExpiryNotices, startExpiryNotices } from "./expiry-notice";
import { applyRetention } from "../../store/retention";
import { pauseExcess } from "../../store/plan-pauses";

export const Snapshot = z.strictObject({
  owner: UserId,
  revision: z.int().positive(),
  plan: Plan,
  renewal: z.int().positive().nullable(),
  next: Plan.nullable(),
  paymentAction: z.boolean(),
  processing: z.boolean(),
});
export type Snapshot = z.infer<typeof Snapshot>;
export async function billing(
  env: Env,
  owner: UserId,
  action: string,
  from?: Plan,
  to?: Plan | null,
) {
  if (!env.BILLING || env.HOSTED_TEST_PLANS === "enabled")
    throw Error("Billing unavailable");
  const response = await env.BILLING.fetch(
    "https://billing.internal/" + action,
    { method: "POST", body: JSON.stringify({ owner, from, to }) },
  );
  if (!response.ok) throw Error("Billing failed");
  const result = z
    .object({
      snapshot: Snapshot.optional(),
      hasCustomer: z.boolean().optional(),
      details: PaymentSummary.extend({ owner: UserId }).optional(),
      url: z.string().optional(),
      closed: z.boolean().optional(),
    })
    .parse(await response.json());
  if (
    (result.details && result.details.owner !== owner) ||
    (result.snapshot && result.snapshot.owner !== owner)
  )
    throw Error("Wrong contract");
  if (result.url) {
    const host =
      action === "portal" ? "billing.stripe.com" : "checkout.stripe.com";
    if (new URL(result.url).origin !== "https://" + host)
      throw Error("Invalid destination");
  }
  return result;
}
// Once a checkout can exist, losing a binding must not bypass cancellation.
export async function confirmClosure(
  env: Env,
  owner: UserId,
  kv: SyncKvStorage,
) {
  if (!env.BILLING && !kv.get("billing-linked") && !kv.get("billing")) return;
  if (!(await billing(env, owner, "close")).closed)
    throw Error("Pending cancellation");
}
export async function reflect(
  env: Env,
  owner: UserId,
  { db, kv }: RouteStore,
  s: Snapshot,
) {
  if (owner !== s.owner || !env.BILLING || env.HOSTED_TEST_PLANS === "enabled")
    throw Error("Invalid contract");
  const previous = kv.get<Snapshot>("billing");
  if (previous && previous.revision >= s.revision) return;
  // An invoice still being finalized cannot shorten retention or pause resources.
  if (s.processing && previous) {
    kv.put("billing", { ...previous, revision: s.revision, processing: true });
    return;
  }
  const now = systemClock.now();
  if (s.plan !== "free" && (!s.renewal || s.renewal <= now))
    throw Error("Missing paid period");
  const d1 = directory(env).db;
  const current = Plan.parse(
    await d1
      .prepare(
        "SELECT plan FROM identities JOIN accounts USING(user_id) WHERE user_id=? AND status='active'",
      )
      .bind(owner)
      .first("plan"),
  );
  const prior = kv.get<Plan>("transition-from") ?? current;
  if (prior !== s.plan || current !== s.plan) {
    kv.put("transition-from", prior);
    const limits = planLimits(s.plan, now);
    await d1.batch([
      d1
        .prepare("UPDATE identities SET plan=? WHERE user_id=?")
        .bind(s.plan, owner),
      d1
        .prepare(
          "UPDATE accounts SET limits_json=? WHERE user_id=? AND status='active'",
        )
        .bind(JSON.stringify(limits), owner),
    ]);
  }
  db.transaction(() => {
    const keep =
      kv.get<{ agents: string[]; addresses: string[]; connections: string[] }>(
        "keep-plan",
      ) ?? null;
    if (prior !== s.plan && (prior === "free" || s.plan === "free")) {
      applyRetention(db, s.plan === "free" ? 30 : 365, now, prior === "free");
      if (s.plan === "free") {
        pauseExcess(db, keep, now);
        startExpiryNotices({ db, kv }, now);
      } else cancelExpiryNotices(kv);
    }
    if (s.next && s.renewal)
      kv.put("next-plan", {
        plan: s.next,
        at: s.renewal,
        keep: s.next === "free" ? keep : null,
      });
    else kv.delete("next-plan");
    if (s.next !== "free") kv.delete("keep-plan");
    kv.delete("transition-from");
    kv.put("billing", s);
  });
}
