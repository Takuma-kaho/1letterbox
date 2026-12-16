// Summarize each deadline once during the downgrade export window.
import { importSecretKey, decryptSecret } from "../../shared/crypto";
import { personalKey } from "../../store/personal-key";
import type { RouteStore } from "../../store/access-routes";
import type { UserId } from "../../shared/ids";
import { upcomingExpiry } from "../../store/retention";
import { logEvent, errorNameOf } from "../../shared/logger";
import { sendExpiryNotice } from "../../external/identity";
const DAY = 86400000;
type Window = { after: number; end: number };

export function cancelExpiryNotices(kv: SyncKvStorage) {
  kv.delete("expiry-notice");
  kv.delete("expiry-window");
}

function scheduleWindow(
  { db, kv }: RouteStore,
  window: Window,
  now: number,
  first: boolean,
) {
  const next = upcomingExpiry(db, window.after, window.end)?.first;
  if (!next) return cancelExpiryNotices(kv);
  // Group close deadlines, keeping at least four days of warning for later
  // batches. The original day-23 reminder remains the latest possible one.
  const due = Math.min(
    window.end - 7 * DAY,
    Math.max(now + (first ? 0 : 3 * DAY), next - 7 * DAY),
  );
  kv.put("expiry-window", window);
  kv.put("expiry-notice", Math.max(now, due));
}

export function startExpiryNotices(store: RouteStore, now: number) {
  scheduleWindow(store, { after: now, end: now + 30 * DAY }, now, true);
}

export async function notifyExpiry(
  env: Env,
  id: UserId,
  { db, kv }: RouteStore,
  now: number,
  send = sendExpiryNotice,
) {
  const due = kv.get<number>("expiry-notice");
  if (due === undefined || due > now) return;
  const window = kv.get<Window>("expiry-window") ?? {
    after: now,
    end: now + 7 * DAY,
  };
  const through = Math.min(window.end, now + 7 * DAY);
  const expiry = upcomingExpiry(db, Math.max(now, window.after), through);
  const advance = () =>
    scheduleWindow({ db, kv }, { ...window, after: through }, now, false);
  if (!expiry?.first) return advance();
  kv.put("expiry-notice", now + 3600000);
  try {
    const contact = kv.get<Uint8Array>("contact");
    if (!contact) throw Error("Missing contact");
    const key = await importSecretKey(await personalKey(kv, env, id));
    const email = await decryptSecret(key, contact, "contact:" + id);
    await send(env, email, expiry.count, expiry.first);
    if (kv.get<number>("expiry-notice") === now + 3600000) advance();
  } catch (error) {
    logEvent("notice_failed", { error_name: errorNameOf(error) });
  }
}
