// Read the current contract directly from the directory on every operation.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import { HostedLimits, type AccountLimits } from "../shared/limits";
import { edition, type TenantContext } from "../shared/tenant";
import { directory } from "./directory";

/** An absent or invalid snapshot cannot confer self-hosted privileges. */
export async function accountLimits(
  env: Env,
  tenant: TenantContext,
  now: number,
): Promise<AccountLimits | null> {
  if (tenant.edition !== edition(env)) return null;
  if (tenant.edition === "self-hosted") return { edition: "self-hosted" };
  const raw = await directory(env)
    .db.prepare(
      "SELECT limits_json FROM accounts WHERE user_id=? AND status='active'",
    )
    .bind(tenant.user_id)
    .first("limits_json");
  if (typeof raw !== "string") return null;
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = HostedLimits.safeParse(snapshot);
  if (!parsed.success || parsed.data.effective_at > now) return null;
  return { edition: "hosted", limits: parsed.data };
}
