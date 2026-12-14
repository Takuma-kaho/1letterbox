// Signing made-up mails with DKIM (ed25519-sha256), to test the checks.
// The canonical forms come from the code under test; they are checked
// separately against the signed example of RFC 8463.
import {
  canonicalBody,
  canonicalHeader,
  type HeaderField,
} from "../../src/ops/receive/dkim";

export type SigningKey = { privateKey: CryptoKey; record: string };

/** A new Ed25519 key, and its DNS record. */
export async function newSigningKey(record = ""): Promise<SigningKey> {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ]);
  if (!("privateKey" in pair)) throw new Error("Expected a key pair.");
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  if (!(raw instanceof ArrayBuffer)) throw new Error("Expected raw bytes.");
  const p = toBase64(new Uint8Array(raw));
  return {
    privateKey: pair.privateKey,
    record: `v=DKIM1; k=ed25519; ${record}p=${p}`,
  };
}

/**
 * A raw mail with one DKIM-Signature on top. `headers` are whole fields such
 * as "From: a@example.com", each name used once. `tags` are put before b=.
 */
export async function signMail(options: {
  key: SigningKey;
  headers: string[];
  body: string;
  tags: string;
}): Promise<Uint8Array> {
  const fields: HeaderField[] = options.headers.map((raw) => ({
    name: raw.slice(0, raw.indexOf(":")),
    raw,
  }));
  const bh = toBase64(await sha256(canonicalBody(options.body, "relaxed")));
  const head = `DKIM-Signature: ${options.tags} bh=${bh}; b=`;
  const signed = /(?:^|;)\s*h=([^;]*)/.exec(options.tags)?.[1] ?? "";
  let data = "";
  for (const name of signed.split(":").map((n) => n.trim().toLowerCase())) {
    const field = fields.find((f) => f.name.toLowerCase() === name);
    if (field !== undefined) data += `${canonicalHeader(field, "relaxed")}\r\n`;
  }
  data += canonicalHeader({ name: "DKIM-Signature", raw: head }, "relaxed");
  const signature = await crypto.subtle.sign(
    "Ed25519",
    options.key.privateKey,
    await sha256(data),
  );
  const text = [
    `${head}${toBase64(new Uint8Array(signature))}`,
    ...options.headers,
    "",
    options.body,
  ].join("\r\n");
  return new TextEncoder().encode(text);
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}
