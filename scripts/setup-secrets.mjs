// Generate the initial cryptographic secrets needed for a self-hosted
// 1LetterBox deployment:
//   - ENCRYPTION_KEY     32 random bytes in base64 (AES-256-GCM / HMAC)
//   - VAPID_PUBLIC_KEY   ECDSA P-256 raw public key in base64url (Web Push)
//   - VAPID_PRIVATE_KEY  ECDSA P-256 private key `d` in base64url (Web Push)
//
// Usage:
//   npm run setup-secrets       prints KEY=value lines (for .dev.vars or Cloudflare Dashboard)
//   npm run setup-secrets:put   pipes JSON directly into `wrangler secret bulk` without
//                               printing the secrets to the terminal
//
// See docs/04_design/01_external/08_setup_operation.md「2-2. 手順」
const { randomBytes, webcrypto } = await import("node:crypto");

const encryptionKey = randomBytes(32).toString("base64");
const pair = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const vapidPublicKey = Buffer.from(
  await webcrypto.subtle.exportKey("raw", pair.publicKey),
).toString("base64url");
const { d: vapidPrivateKey } = await webcrypto.subtle.exportKey(
  "jwk",
  pair.privateKey,
);

if (process.argv.includes("--json")) {
  console.log(
    JSON.stringify({
      ENCRYPTION_KEY: encryptionKey,
      VAPID_PUBLIC_KEY: vapidPublicKey,
      VAPID_PRIVATE_KEY: vapidPrivateKey,
    }),
  );
} else {
  console.log(`ENCRYPTION_KEY=${encryptionKey}`);
  console.log(`VAPID_PUBLIC_KEY=${vapidPublicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${vapidPrivateKey}`);
}
