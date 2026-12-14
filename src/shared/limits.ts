// The server supplies the active plan. No price or payment state enters an operation.
// See docs/04_design/02_internal/01_data_structure.md「2-1. ホスティング版での追加・変更（案）」
import { z } from "zod";

const count = z.int().nonnegative();
/** Null explicitly removes a contract-wide ceiling, never a per-agent ceiling. */
export const HostedLimits = z
  .strictObject({
    version: z.literal(1),
    effective_at: count,
    plan: z.enum(["free", "paid"]),
    agents: count.nullable(),
    addresses: count.nullable(),
    addresses_per_agent: count,
    monthly_dedicated_sends: count,
    personal_connections: count.nullable(),
    retention_days: z.int().positive(),
    storage_bytes: count.nullable(),
  })
  .readonly();

export type AccountLimits =
  | { readonly edition: "self-hosted" }
  | {
      readonly edition: "hosted";
      readonly limits: z.infer<typeof HostedLimits>;
    };
