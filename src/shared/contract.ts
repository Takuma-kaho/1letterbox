import { HostedLimits } from "./limits";
import { z } from "zod";

export const Plan = z.enum(["free", "month", "year"]);
export type Plan = z.infer<typeof Plan>;
export function planLimits(plan: Plan, now: number) {
  const free = plan === "free";
  return HostedLimits.parse({
    version: 1,
    effective_at: now,
    plan: free ? "free" : "paid",
    agents: free ? 2 : null,
    addresses: free ? 5 : null,
    addresses_per_agent: 50,
    monthly_dedicated_sends: free ? 100 : 1000,
    personal_connections: free ? 1 : null,
    retention_days: free ? 30 : 365,
    storage_bytes: null,
  });
}
// Display-only fields. Do not store these in the entitlement snapshot.
const MaskedCard = z.strictObject({
  brand: z.string().regex(/^[a-z_]{1,30}$/),
  last4: z.string().regex(/^[0-9]{4}$/),
});
export const PaymentSummary = z.strictObject({
  card: MaskedCard.extend({
    month: z.int().min(1).max(12),
    year: z.int().min(2000).max(9999),
  }).nullable(),
  invoices: z
    .array(
      z.strictObject({
        at: z.int().positive(),
        cents: z.int().nonnegative(),
        period: z.enum(["month", "year"]).nullish(),
        card: MaskedCard.nullish(),
      }),
    )
    .max(12)
    .nullable(),
});
export type PaymentSummary = z.infer<typeof PaymentSummary>;

export const Provider = z.enum(["google", "github"]);
export type Provider = z.infer<typeof Provider>;
export type Identity = {
  provider: Provider;
  subject: string;
  email: string | null;
};
export type Enrollment = {
  provider: Provider;
  email: string;
  locale: string;
  plan: Plan;
  accepted: number;
};

export function nextCycle(start: number, annual: boolean, now: number) {
  const anchor = new Date(start);
  const day = anchor.getUTCDate();
  const date = new Date(start);
  date.setUTCDate(1);
  do {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + (annual ? 12 : 1));
    const last = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
    );
    date.setUTCDate(Math.min(day, last.getUTCDate()));
  } while (date.getTime() <= now);
  return date.getTime();
}
