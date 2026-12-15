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
