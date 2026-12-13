// Make the app's key pair for browser notices (VAPID, RFC 8292) and print it
// in the form the secrets take. Run once when setting up.
//   npm run vapid-keys        prints KEY=value lines (for .dev.vars)
//   npm run vapid-keys:put    puts both into the deployed Worker's secrets
//                             (the JSON goes straight to `wrangler secret
//                             bulk`, so the private key is never shown)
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

if (process.argv.includes("--json")) {
  console.log(
    JSON.stringify({
      VAPID_PUBLIC_KEY: publicKey,
      VAPID_PRIVATE_KEY: privateKey,
    }),
  );
} else {
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
}
