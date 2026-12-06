// Make the app's key pair for browser notices (VAPID, RFC 8292) and print it
// in the form the secrets take. Run once when setting up, then put each
// value in with `npx wrangler secret put VAPID_PUBLIC_KEY` and
// `npx wrangler secret put VAPID_PRIVATE_KEY`.
// See docs/04_design/02_internal/02_external_interface.md「7. ブラウザの通知（Web Push）」
const { webcrypto } = await import("node:crypto");

const pair = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const publicKey = Buffer.from(
  await webcrypto.subtle.exportKey("raw", pair.publicKey),
).toString("base64url");
const { d: privateKey } = await webcrypto.subtle.exportKey(
  "jwk",
  pair.privateKey,
);

console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
