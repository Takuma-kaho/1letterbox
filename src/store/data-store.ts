// Store selection is server-side and scoped to one invocation. A named
// personal store must also contain a matching local owner.
// See docs/04_design/02_internal/00_internal_design.md「2-2. ユーザーごとのデータの置き場」
import { installBrowserPauses } from "./browser-notices";
import { installPauses } from "./plan-pauses";
import { DurableObject } from "cloudflare:workers";
import { edition, type TenantContext } from "../shared/tenant";
import { UserId } from "../shared/ids";
import { openDb, type Db } from "./db";
import { installForwardingVersions } from "./receipts";
import { installSendBudget } from "./send-budget";
import { installMailStorage } from "./mail-content";
import { getUser } from "./users";

const scopedOwner = Symbol("verified store owner");
type ScopedEnv = Env & { readonly [scopedOwner]?: UserId };

/** Names never overlap the legacy installation, including on bad input. */
export function storeName(tenant: TenantContext): string {
  return tenant.edition === "self-hosted"
    ? "main"
    : `user:${UserId.parse(tenant.user_id)}`;
}

export class DataStore extends DurableObject<Env> {
  protected readonly db: Db;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = openDb(ctx.storage);
    if (edition(env) === "hosted") {
      installForwardingVersions(this.db);
      installMailStorage(this.db);
      installSendBudget(this.db);
      installPauses(this.db);
      installBrowserPauses(this.db);
    }
  }

  /** Compare durable IDs, since the name may be unavailable after a restart. */
  protected owner(): UserId | null {
    if (edition(this.env) !== "hosted") return null;
    const user = getUser(this.db);
    if (user === null) return null;
    const name = storeName({ edition: "hosted", user_id: user.id });
    return this.ctx.id.equals(this.env.DATA_STORE.idFromName(name))
      ? user.id
      : null;
  }

  /** Never bootstrap a missing account as a side effect of a lookup. */
  belongsTo(userId: UserId): boolean {
    return this.owner() === userId;
  }
}

/** Scope a new environment after a directory lookup. Never mutate shared bindings. */
export async function openPersonalStore(
  env: Env,
  userId: UserId,
): Promise<Env | null> {
  if (edition(env) !== "hosted") return null;
  const scoped: ScopedEnv = { ...env, [scopedOwner]: userId };
  return (await getDataStore(scoped).belongsTo(userId)) ? scoped : null;
}

/** A hosted caller has no default, even if there is only one account. */
export function tenantOf(env: ScopedEnv): TenantContext {
  if (edition(env) === "self-hosted") return { edition: "self-hosted" };
  const id = env[scopedOwner];
  if (id === undefined) throw new Error("Missing personal store");
  return { edition: "hosted", user_id: id };
}

/** Resolve the one authorised store for all operation call sites. */
export function getDataStore(env: Env) {
  return env.DATA_STORE.getByName(storeName(tenantOf(env)));
}
