// Checking the sender of a received mail: DKIM signatures, and whether a
// verified signature's domain matches the From domain (DMARC alignment).
// Anything that cannot be checked counts as not verified.
// - Only rsa-sha256 (keys of 1024 bits or more) and ed25519-sha256 count.
// - A signature with l= (only part of the body signed) does not count,
//   because text added after the signed part would look verified.
// - Alignment is checked without the public suffix list: the domains must be
//   the same, or one must be a subdomain of the other. Sibling subdomains do
//   not align, which fails closed. Whether to add the list is #29.
// See docs/04_design/02_internal/03_processing_logic.md「3-2. 送信元の確認（verify）」
import { DKIM_MAX_SIGNATURES } from "../../shared/config";

/** One header field as it came: its name, and the whole field without the final CRLF. */
export type HeaderField = { name: string; raw: string };
export type ParsedMail = { headers: HeaderField[]; body: string };
export type KeyLookup = (name: string) => Promise<string[] | null>;

const MIN_RSA_BITS = 1024;
const WSP = /[ \t]+/g;

/** Whether the mail has a valid DKIM signature whose domain matches the From domain. */
export async function isSenderVerified(
  raw: Uint8Array,
  deps: { lookupTxt: KeyLookup; now: number },
): Promise<boolean> {
  const mail = parseMail(raw);
  const fromDomain = fromDomainOf(mail.headers);
  if (fromDomain === null) return false;
  const signatures = mail.headers
    .filter((field) => field.name.toLowerCase() === "dkim-signature")
    .slice(0, DKIM_MAX_SIGNATURES);
  for (const signature of signatures) {
    const domain = await verifySignature(mail, signature, deps);
    if (domain !== null && isAligned(domain, fromDomain)) return true;
  }
  return false;
}

/**
 * Split a raw mail into header fields and the body. Bytes are kept one to one
 * as characters, so 8-bit content hashes the same as it came. Bare LF line
 * ends become CRLF.
 */
export function parseMail(raw: Uint8Array): ParsedMail {
  const text = textOf(raw).replace(/\r?\n/g, "\r\n");
  const end = text.indexOf("\r\n\r\n");
  const head = end === -1 ? text : text.slice(0, end);
  const body = end === -1 ? "" : text.slice(end + 4);
  const headers: HeaderField[] = [];
  for (const line of head.split("\r\n")) {
    const last = headers.at(-1);
    if (/^[ \t]/.test(line) && last !== undefined) {
      last.raw += `\r\n${line}`;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers.push({ name: line.slice(0, colon).trim(), raw: line });
  }
  return { headers, body };
}

/** The domain of the single address in the single From field, in lower case. */
export function fromDomainOf(headers: readonly HeaderField[]): string | null {
  const fields = headers.filter((field) => field.name.toLowerCase() === "from");
  const field = fields[0];
  if (fields.length !== 1 || field === undefined) return null;
  const value = unfold(field.raw.slice(field.raw.indexOf(":") + 1)).trim();
  const brackets = [...value.matchAll(/<([^<>]*)>/g)];
  // Several addresses, or a list without brackets, cannot be matched to one sender.
  if (brackets.length > 1) return null;
  const address = brackets[0]?.[1]?.trim() ?? value;
  if (brackets.length === 0 && value.includes(",")) return null;
  const match = /^[^@\s<>]+@([a-z0-9.-]+)$/i.exec(address);
  return match?.[1] === undefined ? null : normalizeDomain(match[1]);
}

/** Whether a signature domain matches the From domain: the same, or one a subdomain of the other. */
export function isAligned(
  signatureDomain: string,
  fromDomain: string,
): boolean {
  const d = normalizeDomain(signatureDomain);
  const from = normalizeDomain(fromDomain);
  return d === from || from.endsWith(`.${d}`) || d.endsWith(`.${from}`);
}

/**
 * Check one DKIM-Signature field, or with `arc`, one ARC-Message-Signature
 * field (RFC 8617, 4.1.2): the same check, but with no v= tag, and i= is the
 * instance of the ARC set, not an identity. Returns its d= domain if it is
 * valid, otherwise null.
 */
export async function verifySignature(
  mail: ParsedMail,
  signature: HeaderField,
  deps: { lookupTxt: KeyLookup; now: number },
  options: { arc?: boolean } = {},
): Promise<string | null> {
  const arc = options.arc === true;
  const tags = parseTags(valueOf(signature));
  if (tags === null) return null;
  const algorithm = tags.get("a");
  const domain = tags.get("d");
  const selector = tags.get("s");
  const signed = tags.get("h");
  const bodyHash = tags.get("bh");
  const value = tags.get("b");
  if (
    (!arc && tags.get("v") !== "1") ||
    (algorithm !== "rsa-sha256" && algorithm !== "ed25519-sha256") ||
    domain === undefined ||
    selector === undefined ||
    signed === undefined ||
    bodyHash === undefined ||
    value === undefined ||
    tags.has("l") ||
    !isHostName(domain) ||
    !isHostName(selector)
  )
    return null;
  const signedNames = signed
    .split(":")
    .map((name) => name.trim().toLowerCase());
  if (!signedNames.includes("from")) return null;
  // An ARC-Message-Signature must not sign ARC-Seal fields (RFC 8617, 4.1.2).
  if (arc && signedNames.includes("arc-seal")) return null;
  const expires = tags.get("x");
  if (expires !== undefined && Number(expires) * 1000 < deps.now) return null;
  const identity = arc ? undefined : tags.get("i");
  const identityDomain =
    identity === undefined
      ? null
      : normalizeDomain(identity.slice(identity.lastIndexOf("@") + 1));
  if (
    identityDomain !== null &&
    identityDomain !== normalizeDomain(domain) &&
    !identityDomain.endsWith(`.${normalizeDomain(domain)}`)
  )
    return null;

  const [headerMode, bodyMode = "simple"] = (
    tags.get("c") ?? "simple/simple"
  ).split("/");
  if (!isMode(headerMode) || !isMode(bodyMode)) return null;

  const computedBodyHash = toBase64(
    await sha256(canonicalBody(mail.body, bodyMode)),
  );
  if (computedBodyHash !== removeWhitespace(bodyHash)) return null;

  const key = await findKey(
    deps.lookupTxt,
    `${selector}._domainkey.${domain}`,
    algorithm,
  );
  if (key === null) return null;
  // t=s in the key: the identity must be the domain itself, not a subdomain.
  if (
    key.strict &&
    identityDomain !== null &&
    identityDomain !== normalizeDomain(domain)
  )
    return null;

  const data = bytesOf(
    signedHeaders(
      mail.headers,
      signatureWithoutValue(signature),
      signedNames,
      headerMode,
    ),
  );
  const signatureBytes = fromBase64(removeWhitespace(value));
  if (signatureBytes === null) return null;
  const valid = await verifyBytes(algorithm, key.bytes, signatureBytes, data);
  return valid ? normalizeDomain(domain) : null;
}

/**
 * Check a signature made over `data` that is not tied to the body, such as an
 * ARC-Seal (RFC 8617, 4.1.3). Returns its d= domain if it is valid, otherwise null.
 */
export async function verifyDataSignature(
  signature: HeaderField,
  data: string,
  deps: { lookupTxt: KeyLookup },
): Promise<string | null> {
  const tags = parseTags(valueOf(signature));
  if (tags === null) return null;
  const algorithm = tags.get("a");
  const domain = tags.get("d");
  const selector = tags.get("s");
  const value = tags.get("b");
  if (
    (algorithm !== "rsa-sha256" && algorithm !== "ed25519-sha256") ||
    domain === undefined ||
    selector === undefined ||
    value === undefined ||
    !isHostName(domain) ||
    !isHostName(selector)
  )
    return null;
  const key = await findKey(
    deps.lookupTxt,
    `${selector}._domainkey.${domain}`,
    algorithm,
  );
  if (key === null) return null;
  const signatureBytes = fromBase64(removeWhitespace(value));
  if (signatureBytes === null) return null;
  const valid = await verifyBytes(
    algorithm,
    key.bytes,
    signatureBytes,
    bytesOf(data),
  );
  return valid ? normalizeDomain(domain) : null;
}

type Mode = "simple" | "relaxed";

function isMode(value: string | undefined): value is Mode {
  return value === "simple" || value === "relaxed";
}

/** Canonical body. See RFC 6376, 3.4.3 and 3.4.4. */
export function canonicalBody(body: string, mode: Mode): string {
  let lines = body.split("\r\n");
  // The text after the last CRLF is not a full line; keep it as a line.
  if (lines.at(-1) === "") lines = lines.slice(0, -1);
  if (mode === "relaxed")
    lines = lines.map((line) => line.replace(WSP, " ").replace(/ $/, ""));
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  if (lines.length === 0) return mode === "simple" ? "\r\n" : "";
  return `${lines.join("\r\n")}\r\n`;
}

/** Canonical header field, without the final CRLF. See RFC 6376, 3.4.1 and 3.4.2. */
export function canonicalHeader(field: HeaderField, mode: Mode): string {
  if (mode === "simple") return field.raw;
  const colon = field.raw.indexOf(":");
  const name = field.raw.slice(0, colon).trim().toLowerCase();
  const value = unfold(field.raw.slice(colon + 1))
    .replace(WSP, " ")
    .trim();
  return `${name}:${value}`;
}

/**
 * The signed header fields in order, then the signature field itself without
 * its final CRLF. For each name in h=, the last field not used yet is taken,
 * from the bottom up. A name with no field left adds nothing.
 */
function signedHeaders(
  headers: readonly HeaderField[],
  signature: HeaderField,
  names: readonly string[],
  mode: Mode,
): string {
  const used = new Set<number>();
  let out = "";
  for (const name of names) {
    for (let i = headers.length - 1; i >= 0; i -= 1) {
      const field = headers[i];
      if (
        field === undefined ||
        used.has(i) ||
        field.name.toLowerCase() !== name
      )
        continue;
      used.add(i);
      out += `${canonicalHeader(field, mode)}\r\n`;
      break;
    }
  }
  return out + canonicalHeader(signature, mode);
}

/** The signature field with the value of its b= tag removed, as it is signed. */
export function signatureWithoutValue(signature: HeaderField): HeaderField {
  const colon = signature.raw.indexOf(":");
  const parts = signature.raw.slice(colon + 1).split(";");
  const emptied = parts.map((part) => {
    const equals = part.indexOf("=");
    if (equals === -1 || part.slice(0, equals).trim() !== "b") return part;
    return part.slice(0, equals + 1);
  });
  return {
    name: signature.name,
    raw: `${signature.raw.slice(0, colon + 1)}${emptied.join(";")}`,
  };
}

/** Tags of a tag list (name=value; ...). Null if a name repeats or a part has no =. */
export function parseTags(text: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  for (const part of text.split(";")) {
    if (part.trim() === "") continue;
    const equals = part.indexOf("=");
    if (equals === -1) return null;
    const name = part.slice(0, equals).trim();
    if (tags.has(name)) return null;
    tags.set(name, unfold(part.slice(equals + 1)).trim());
  }
  return tags;
}

type PublicKey = { bytes: Uint8Array; strict: boolean };

async function findKey(
  lookupTxt: KeyLookup,
  name: string,
  algorithm: "rsa-sha256" | "ed25519-sha256",
): Promise<PublicKey | null> {
  const records = await lookupTxt(name);
  if (records === null) return null;
  const wanted = algorithm === "rsa-sha256" ? "rsa" : "ed25519";
  for (const record of records) {
    const tags = parseTags(record);
    if (tags === null) continue;
    const version = tags.get("v");
    if (version !== undefined && version !== "DKIM1") continue;
    if ((tags.get("k") ?? "rsa") !== wanted) continue;
    const hashes = tags.get("h");
    if (
      hashes !== undefined &&
      !hashes
        .split(":")
        .map((h) => h.trim())
        .includes("sha256")
    )
      continue;
    const services = tags.get("s");
    if (
      services !== undefined &&
      !services.split(":").some((s) => ["*", "email"].includes(s.trim()))
    )
      continue;
    // An empty p= means the key was revoked.
    const bytes = fromBase64(removeWhitespace(tags.get("p") ?? ""));
    if (bytes === null || bytes.length === 0) continue;
    const flags = (tags.get("t") ?? "").split(":").map((f) => f.trim());
    return { bytes, strict: flags.includes("s") };
  }
  return null;
}

async function verifyBytes(
  algorithm: "rsa-sha256" | "ed25519-sha256",
  key: Uint8Array,
  signature: Uint8Array,
  data: Uint8Array,
): Promise<boolean> {
  try {
    if (algorithm === "ed25519-sha256") {
      const publicKey = await crypto.subtle.importKey(
        "raw",
        key,
        { name: "Ed25519" },
        false,
        ["verify"],
      );
      // Ed25519 in DKIM signs the SHA-256 hash of the data (RFC 8463, 3).
      return await crypto.subtle.verify(
        "Ed25519",
        publicKey,
        signature,
        await sha256Bytes(data),
      );
    }
    const publicKey = await crypto.subtle.importKey(
      "spki",
      key,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (!isLargeEnough(publicKey)) return false;
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signature,
      data,
    );
  } catch {
    // A key or signature in a wrong form cannot be checked.
    return false;
  }
}

function isLargeEnough(key: CryptoKey): boolean {
  const algorithm = key.algorithm;
  return (
    "modulusLength" in algorithm &&
    typeof algorithm.modulusLength === "number" &&
    algorithm.modulusLength >= MIN_RSA_BITS
  );
}

/** The value of a header field: everything after the first colon, still folded. */
export function valueOf(field: HeaderField): string {
  return field.raw.slice(field.raw.indexOf(":") + 1);
}

function unfold(text: string): string {
  return text.replace(/\r\n(?=[ \t])/g, "");
}

function removeWhitespace(text: string): string {
  return text.replace(/[ \t\r\n]+/g, "");
}

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.$/, "");
}

function isHostName(value: string): boolean {
  return /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*\.?$/i.test(
    value,
  );
}

/** Characters made from bytes (parseMail) back to bytes. */
function bytesOf(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

async function sha256(text: string): Promise<Uint8Array> {
  return sha256Bytes(bytesOf(text));
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

function toBase64(bytes: Uint8Array): string {
  return btoa(textOf(bytes));
}

/**
 * Bytes to characters one to one. Done in chunks, because a mail can be
 * 25 MB and adding one character at a time costs too much CPU time.
 */
function textOf(bytes: Uint8Array): string {
  const chunk = 8192;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunk)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  return parts.join("");
}

function fromBase64(text: string): Uint8Array | null {
  try {
    return bytesOf(atob(text));
  } catch {
    return null;
  }
}
