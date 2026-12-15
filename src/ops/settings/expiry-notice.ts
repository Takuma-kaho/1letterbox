// One reminder for the export window after a downgrade, never mail content.
import { importSecretKey, decryptSecret } from "../../shared/crypto";
import { personalKey } from "../../store/personal-key";
import type { RouteStore } from "../../store/access-routes";
import type { UserId } from "../../shared/ids";
import { upcomingExpiry } from "../../store/retention";
import { logEvent, errorNameOf } from "../../shared/logger";
import { sendExpiryNotice } from "../../external/identity";
export async function notifyExpiry(
  env: Env,
  id: UserId,
  { db, kv }: RouteStore,
  now: number,
  send = sendExpiryNotice,
) {
  const due = kv.get<number>("expiry-notice");
  if (due === undefined || due > now) return;
  const expiry = upcomingExpiry(db, now);
  if (!expiry?.first) {
    kv.delete("expiry-notice");
    return;
  }
  kv.put("expiry-notice", now + 3600000);
  try {
    const contact = kv.get<Uint8Array>("contact");
    if (!contact) throw Error("Missing contact");
    const key = await importSecretKey(await personalKey(kv, env, id));
    const email = await decryptSecret(key, contact, "contact:" + id);
    await send(env, email, expiry.count, expiry.first);
    kv.delete("expiry-notice");
  } catch (error) {
    logEvent("notice_failed", { error_name: errorNameOf(error) });
  }
}
