// Sealing made-up mails with ARC (ed25519-sha256), as a forwarding mail
// service would, to test the checks. No real mail content.
import {
  canonicalBody,
  canonicalHeader,
  type HeaderField,
} from "../../src/ops/receive/dkim";
import type { SigningKey } from "./dkim";

export type ArcSealer = {
  key: SigningKey;
  domain: string;
  /** What the sealer found of the chain before it. */
  cv: "none" | "pass" | "fail";
  /** The Authentication-Results the sealer recorded, after "i=N; ". */
  results: string;
};

/**
 * A raw mail with ARC sets added in order, one per sealer, newest on top.
 * `headers` are whole fields such as "From: a@example.com".
 */
export async function arcSealedMail(options: {
  headers: string[];
  body: string;
  sealers: ArcSealer[];
}): Promise<Uint8Array> {
  const original: HeaderField[] = options.headers.map(field);
  const bh = toBase64(await sha256(canonicalBody(options.body, "relaxed")));
  const sets: HeaderField[][] = [];
  for (const [index, sealer] of options.sealers.entries()) {
    const i = index + 1;
    const results = field(
      `ARC-Authentication-Results: i=${i}; ${sealer.results}`,
    );
    const amsHead = `ARC-Message-Signature: i=${i}; a=ed25519-sha256; c=relaxed/relaxed; d=${sealer.domain}; s=arc; h=from:to:subject; bh=${bh}; b=`;
    let amsData = "";
    for (const name of ["from", "to", "subject"]) {
      const f = original.find((h) => h.name.toLowerCase() === name);
      if (f !== undefined) amsData += `${canonicalHeader(f, "relaxed")}\r\n`;
    }
    amsData += canonicalHeader(field(amsHead), "relaxed");
    const signature = field(`${amsHead}${await sign(sealer.key, amsData)}`);
    const sealHead = `ARC-Seal: i=${i}; a=ed25519-sha256; cv=${sealer.cv}; d=${sealer.domain}; s=arc; b=`;
    const parts: string[] = [];
    for (const set of [...sets, [results, signature, field(sealHead)]]) {
      for (const f of set) parts.push(canonicalHeader(f, "relaxed"));
    }
    const seal = field(
      `${sealHead}${await sign(sealer.key, parts.join("\r\n"))}`,
    );
    sets.push([results, signature, seal]);
  }
  const top = sets
    .reverse()
    .flatMap(([results, signature, seal]) => [seal, signature, results])
    .filter((f): f is HeaderField => f !== undefined)
    .map((f) => f.raw);
  const text = [...top, ...options.headers, "", options.body].join("\r\n");
  return new TextEncoder().encode(text);
}

function field(raw: string): HeaderField {
  return { name: raw.slice(0, raw.indexOf(":")), raw };
}

async function sign(key: SigningKey, data: string): Promise<string> {
  const signature = await crypto.subtle.sign(
    "Ed25519",
    key.privateKey,
    await sha256(data),
  );
  return toBase64(new Uint8Array(signature));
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
