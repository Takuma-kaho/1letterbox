// Secrets (🔒 in the data structure design) are encrypted before they are
// stored, with a key kept in Cloudflare's secret store. Keys and tokens from
// outside are stored only as hashes.
// See docs/04_design/01_external/07_security.md「9. 暗号化」 and
// docs/05_development/01_coding_rules.md「5-1. 守りに関わる決まり」

const FORMAT_VERSION = 1;
const IV_BYTES = 12;
const KEY_BYTES = 32;

function decodeSecretKeyBytes(base64: string): Uint8Array {
  const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  if (raw.length !== KEY_BYTES)
    throw new Error("The secret key must be 32 bytes.");
  return raw;
}

/** Load the AES-256-GCM key from its base64 form. Throws if it is not 32 bytes. */
export async function importSecretKey(base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    decodeSecretKeyBytes(base64),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypt a secret for storage. `context` names where it is stored (for
 * example "codes.value"). It is bound to the result, so an encrypted value
 * copied to another column cannot be decrypted there.
 * The result is: format version (1 byte), IV (12 bytes), ciphertext and tag.
 */
export async function encryptSecret(
  key: CryptoKey,
  plaintext: string,
  context: string,
): Promise<Uint8Array> {
  return encryptBytes(key, new TextEncoder().encode(plaintext), context);
}

export async function encryptBytes(
  key: CryptoKey,
  bytes: Uint8Array,
  context: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
    key,
    bytes,
  );
  const out = new Uint8Array(1 + IV_BYTES + sealed.byteLength);
  out[0] = FORMAT_VERSION;
  out.set(iv, 1);
  out.set(new Uint8Array(sealed), 1 + IV_BYTES);
  return out;
}

/** Decrypt a value made by encryptSecret with the same context. Throws if it was changed or the context differs. */
export async function decryptSecret(
  key: CryptoKey,
  sealed: Uint8Array,
  context: string,
): Promise<string> {
  return new TextDecoder().decode(await decryptBytes(key, sealed, context));
}

export async function decryptBytes(
  key: CryptoKey,
  sealed: Uint8Array,
  context: string,
): Promise<ArrayBuffer> {
  if (sealed[0] !== FORMAT_VERSION) throw new Error("Unknown secret format.");
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: sealed.subarray(1, 1 + IV_BYTES),
      additionalData: new TextEncoder().encode(context),
    },
    key,
    sealed.subarray(1 + IV_BYTES),
  );
  return plain;
}

/** SHA-256 of a text, as lowercase hex. Used for keys, tokens, and retired addresses. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Compare two texts in a time that does not depend on where they differ.
 * Both are hashed first, so the lengths match and the length is not leaked.
 */
export async function timingSafeEqualText(
  a: string,
  b: string,
): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function importHmacKey(base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    decodeSecretKeyBytes(base64),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

/** Compute an HMAC-SHA256 lowercase hex digest using the 32-byte secret key. */
export async function signHmacHex(
  base64Key: string,
  payload: string,
): Promise<string> {
  const key = await importHmacKey(base64Key);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return Array.from(new Uint8Array(signature), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** Verify an HMAC-SHA256 hex digest in constant time. */
export async function verifyHmacHex(
  base64Key: string,
  payload: string,
  signatureHex: string,
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(signatureHex)) return false;
  const expected = await signHmacHex(base64Key, payload);
  return timingSafeEqualText(expected, signatureHex);
}
