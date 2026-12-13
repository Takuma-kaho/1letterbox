// Browser notices on this device: the service worker that shows them, and
// the push subscription the server sends them to.
// See docs/04_design/02_internal/02_external_interface.md「7. ブラウザの通知（Web Push）」 and
// docs/04_design/02_internal/04_screen_detail.md「3-10. S08 通知の設定（S07 設定の「通知」タブ）」
import { PushSubscription } from "../../../src/shared/inputs";

/** The started service worker, kept so a click can subscribe without waiting. */
let startedWorker: ServiceWorkerRegistration | null = null;

/** Register the service worker that shows notices. Safe to call when unsupported. */
export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  void navigator.serviceWorker.ready.then((registration) => {
    startedWorker = registration;
  });
}

/** What asking this browser for notices came to. */
export type BrowserSubscribeOutcome =
  | { kind: "subscribed"; subscription: PushSubscription }
  /** iPhone and iPad take notices only from a page added to the Home Screen. */
  | { kind: "needs_home_screen" }
  | { kind: "unsupported" }
  | { kind: "denied" }
  | { kind: "failed" };

function isAppleMobile(userAgent: string): boolean {
  return /iPhone|iPad|iPod/.test(userAgent);
}

/** A base64url key as bytes, as `applicationServerKey` takes it. */
export function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function subscribe(
  manager: PushManager,
  key: Uint8Array<ArrayBuffer>,
): Promise<globalThis.PushSubscription> {
  const options = { userVisibleOnly: true, applicationServerKey: key };
  try {
    return await manager.subscribe(options);
  } catch (error) {
    // A subscription made with an older key is in the way: drop it and retry.
    const old =
      Notification.permission === "granted"
        ? await manager.getSubscription()
        : null;
    if (old === null) throw error;
    await old.unsubscribe();
    return manager.subscribe(options);
  }
}

/** How long to wait for the service worker before giving up. */
const WORKER_WAIT_MS = 10_000;

/** The service worker, or null when it does not start (it never settles then). */
function readyWorker(): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), WORKER_WAIT_MS),
    ),
  ]);
}

/**
 * Ask this browser for notices and subscribe it with the app's public key.
 * Subscribing shows the browser's own permission prompt. Safari takes it only
 * straight from the click, so nothing is awaited before it when the service
 * worker has already started.
 */
export async function subscribeThisBrowser(
  publicKey: string,
): Promise<BrowserSubscribeOutcome> {
  if (
    !("serviceWorker" in navigator) ||
    typeof window.PushManager === "undefined" ||
    typeof window.Notification === "undefined"
  )
    return {
      kind: isAppleMobile(navigator.userAgent)
        ? "needs_home_screen"
        : "unsupported",
    };
  if (Notification.permission === "denied") return { kind: "denied" };
  try {
    const registration = startedWorker ?? (await readyWorker());
    if (registration === null) return { kind: "failed" };
    let subscription: globalThis.PushSubscription;
    try {
      subscription = await subscribe(
        registration.pushManager,
        keyBytes(publicKey),
      );
    } catch {
      return Notification.permission === "granted"
        ? { kind: "failed" }
        : { kind: "denied" };
    }
    const json = subscription.toJSON();
    const parsed = PushSubscription.safeParse({
      endpoint: json.endpoint,
      keys: json.keys,
    });
    return parsed.success
      ? { kind: "subscribed", subscription: parsed.data }
      : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}
