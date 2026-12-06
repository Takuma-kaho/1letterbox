// Browser notices (Web Push) with the platform's own crypto: the message is
// encrypted for the browser (RFC 8291, aes128gcm) and the request is signed
// with the app's VAPID key (RFC 8292). Only the browser can read the notice;
// the push service in between sees the size and the time.
// See docs/04_design/02_internal/02_external_interface.md「7. ブラウザの通知（Web Push）」
import type { PushSubscription } from "../shared/inputs";

/**
 * The push services browsers use. Notices go only to these hosts, so a
 * stored endpoint cannot make the app call some other server.
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
];
const PUSH_HOST_SUFFIXES = [".notify.windows.com", ".push.apple.com"];

export function isPushEndpoint(endpoint: string): boolean {
  const { protocol, hostname } = new URL(endpoint);
  return (
    protocol === "https:" &&
    (PUSH_HOSTS.includes(hostname) ||
      PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix)))
  );
}

/** The app's VAPID key pair, base64url: the 65-byte public key and the 32-byte private key. */
export type VapidKeys = { public_key: string; private_key: string };

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const encoder = new TextEncoder();

/** The bytes on a buffer of their own, as the crypto functions take them. */
function own(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

/** A raw key's bytes. Raw export always gives bytes. */
async function rawKey(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const exported = await crypto.subtle.exportKey("raw", key);
  if (!(exported instanceof ArrayBuffer)) throw new Error("Not a raw key.");
  return new Uint8Array(exported);
}

async function newEcdhKeyPair(): Promise<CryptoKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  if (!("privateKey" in pair)) throw new Error("Not a key pair.");
  return pair;
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", own(ikm), "HKDF", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: own(salt), info: own(info) },
      key,
      length * 8,
    ),
  );
}

/** Records are this long at most. A notice is far shorter, so it is one record. */
const RECORD_SIZE = 4096;

/**
 * Encrypt a notice for one browser (RFC 8291). The answer is the request
 * body: the header (salt, record size, the app's one-time public key) and
 * the encrypted record.
 */
export async function encryptPush(
  subscription: PushSubscription,
  plaintext: Uint8Array,
  // Tests pass fixed values to compare with the RFC's example.
  fixed?: { salt: Uint8Array; keyPair: CryptoKeyPair },
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = fromBase64Url(subscription.keys.p256dh);
  const authSecret = fromBase64Url(subscription.keys.auth);
  const keyPair = fixed?.keyPair ?? (await newEcdhKeyPair());
  const asPublic = await rawKey(keyPair.publicKey);
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  // The standard name of the other side's key is `public`.
  const ecdh = { name: "ECDH", public: uaKey };
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(ecdh, keyPair.privateKey, 256),
  );
  const ikm = await hkdf(
    authSecret,
    ecdhSecret,
    concat(encoder.encode("WebPush: info\0"), uaPublic, asPublic),
    32,
  );
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(
    salt,
    ikm,
    encoder.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    salt,
    ikm,
    encoder.encode("Content-Encoding: nonce\0"),
    12,
  );
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
    "encrypt",
  ]);
  // 0x02 marks the last (and only) record.
  const record = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      aesKey,
      concat(plaintext, new Uint8Array([2])),
    ),
  );
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, record);
}

/** The app's VAPID private key, ready to sign. */
async function importVapidKey(keys: VapidKeys): Promise<CryptoKey> {
  const publicKey = fromBase64Url(keys.public_key);
  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(publicKey.slice(1, 33)),
      y: toBase64Url(publicKey.slice(33, 65)),
      d: keys.private_key,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/** How long a VAPID signature stays good. The most RFC 8292 allows is 24 hours. */
const VAPID_TTL_SECONDS = 12 * 60 * 60;

/**
 * The Authorization header for one push service (RFC 8292): a JWT signed
 * with the app's key, for the service's origin, with a contact URL.
 */
export async function vapidAuthorization(
  keys: VapidKeys,
  endpoint: string,
  contact: string,
  nowMs: number,
): Promise<string> {
  const header = toBase64Url(
    encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })),
  );
  const claims = toBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(nowMs / 1000) + VAPID_TTL_SECONDS,
        sub: contact,
      }),
    ),
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      await importVapidKey(keys),
      encoder.encode(`${header}.${claims}`),
    ),
  );
  return `vapid t=${header}.${claims}.${toBase64Url(signature)}, k=${keys.public_key}`;
}

export type PushOutcome = "sent" | "gone" | "failed";

/**
 * Send one notice to one browser. "gone" means the browser no longer takes
 * notices there (404 or 410), so the target should be removed.
 */
export async function sendPush(
  fetcher: typeof fetch,
  keys: VapidKeys,
  subscription: PushSubscription,
  payload: unknown,
  contact: string,
  nowMs: number,
): Promise<PushOutcome> {
  if (!isPushEndpoint(subscription.endpoint)) return "failed";
  const body = await encryptPush(
    subscription,
    encoder.encode(JSON.stringify(payload)),
  );
  const response = await fetcher(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuthorization(
        keys,
        subscription.endpoint,
        contact,
        nowMs,
      ),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      // A notice older than a day is no use.
      TTL: "86400",
      Urgency: "high",
    },
    body,
  });
  if (response.status === 404 || response.status === 410) return "gone";
  return response.ok ? "sent" : "failed";
}
