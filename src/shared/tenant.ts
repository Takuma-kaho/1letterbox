// Deployment selection happens before routing. A tenant is a verified identity,
// never a value from the request body or a container for encryption keys.
// See docs/04_design/02_internal/00_internal_design.md「2-4. ホスティング版で追加する構成（案）」
import type { UserId } from "./ids";

export type TenantContext =
  | { readonly edition: "self-hosted" }
  | { readonly edition: "hosted"; readonly user_id: UserId };

export interface Deployment {
  HOSTED_SEND_MODE?: string;
  BILLING?: Pick<Fetcher, "fetch">;
  EDITION?: string;
  HOSTED_APP_ORIGIN?: string;
  HOSTED_SITE?: Pick<Fetcher, "fetch">;
  HOSTED_SITE_ORIGIN?: string;
  HOSTED_TEST_PLANS?: string;
  HOSTED_CONTACT_FROM?: string;
  HOSTED_DB?: D1Database;
  HOSTED_ROUTE_KEY?: string;
  HOSTED_LINK_KEY?: string;
  HOSTED_WRAP_KEY?: string;
}

/** Older installations have no edition or hosted bindings. */
export function edition(env: Deployment): TenantContext["edition"] {
  if (env.EDITION === "hosted") return "hosted";
  if (
    (env.EDITION === undefined || env.EDITION === "self-hosted") &&
    env.HOSTED_SEND_MODE === undefined &&
    env.BILLING === undefined &&
    env.HOSTED_SITE === undefined &&
    env.HOSTED_SITE_ORIGIN === undefined &&
    env.HOSTED_CONTACT_FROM === undefined &&
    env.HOSTED_APP_ORIGIN === undefined &&
    env.HOSTED_TEST_PLANS === undefined &&
    env.HOSTED_DB === undefined &&
    env.HOSTED_ROUTE_KEY === undefined &&
    env.HOSTED_LINK_KEY === undefined &&
    env.HOSTED_WRAP_KEY === undefined
  )
    return "self-hosted";
  throw new Error("Invalid deployment configuration");
}
