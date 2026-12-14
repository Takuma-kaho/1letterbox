// Checking forwarded personal mail with ARC (RFC 8617). A mail service that
// forwards a mail seals what it saw. When the chain of seals is valid and the
// newest seal is the connected mail service's, the result that service
// recorded for the original sender can be used. The service that receives
// mail for the Worker seals it once more on top; that one seal is checked
// too, and the mail service's seal is then the one just under it.
// Anything that cannot be checked counts as not checked.
// See docs/04_design/02_internal/03_processing_logic.md「3-2. 送信元の確認（verify）」
import type { ArcFailure } from "../../shared/codes";
import { ARC_MAX_SETS, ARC_RECEIVER_SEALERS } from "../../shared/config";
import {
  canonicalHeader,
  fromDomainOf,
  parseTags,
  signatureWithoutValue,
  valueOf,
  verifyDataSignature,
  verifySignature,
  type HeaderField,
  type KeyLookup,
  type ParsedMail,
} from "./dkim";

type ArcSet = {
  seal: HeaderField;
  signature: HeaderField;
  results: HeaderField;
};

export type ArcCheck = {
  /** The domain of the newest seal. */
  sealer: string;
  /** Whether the sealer recorded that the original sender passed DMARC for the From domain. */
  sender_verified: boolean;
};

export type ArcInspection =
  | { ok: true; check: ArcCheck }
  /** `sets` is how many ARC sets the mail has; `instance`, the one that failed. */
  | { ok: false; failure: ArcFailure; sets: number; instance?: number };

/**
 * Check the ARC chain of a mail. Returns null if the chain is broken, missing,
 * or longer than allowed, or if the newest seal is not by `sealerDomain`.
 */
export async function checkArc(
  mail: ParsedMail,
  sealerDomain: string,
  deps: { lookupTxt: KeyLookup; now: number },
): Promise<ArcCheck | null> {
  const inspection = await inspectArc(mail, sealerDomain, deps);
  return inspection.ok ? inspection.check : null;
}

/** checkArc, saying which check failed when the chain does not pass. */
export async function inspectArc(
  mail: ParsedMail,
  sealerDomain: string,
  deps: { lookupTxt: KeyLookup; now: number },
): Promise<ArcInspection> {
  const sets = arcSets(mail.headers);
  if (typeof sets === "string") return { ok: false, failure: sets, sets: 0 };
  const newest = sets.at(-1);
  if (newest === undefined) return { ok: false, failure: "no_sets", sets: 0 };
  const fail = (failure: ArcFailure, index: number): ArcInspection => ({
    ok: false,
    failure,
    sets: sets.length,
    instance: index + 1,
  });

  // Each seal says what it found of the chain before it. The first has none
  // before it; any later one must have found a valid chain.
  for (const [index, set] of sets.entries()) {
    const cv = parseTags(valueOf(set.seal))?.get("cv");
    if (cv !== (index === 0 ? "none" : "pass"))
      return fail("chain_failed", index);
  }

  const last = sets.length - 1;
  // One seal of the receiving service on top: the mail service's is under it.
  const receiverOnTop =
    sets.length >= 2 && ARC_RECEIVER_SEALERS.includes(sealDomainOf(newest));
  const serviceIndex = receiverOnTop ? last - 1 : last;
  const service = sets[serviceIndex];
  if (service === undefined) return fail("no_sets", last);
  const signer = await verifySignature(mail, service.signature, deps, {
    arc: true,
  });
  if (signer === null) return fail("signature_invalid", serviceIndex);
  if (signer !== sealerDomain)
    return fail("signature_other_domain", serviceIndex);

  for (const [index, set] of sets.entries()) {
    const sealer = await verifyDataSignature(
      set.seal,
      sealedData(sets.slice(0, index + 1)),
      deps,
    );
    if (sealer === null) return fail("seal_invalid", index);
    if (index === serviceIndex && sealer !== sealerDomain)
      return fail("sealer_other_domain", index);
    if (index > serviceIndex && !ARC_RECEIVER_SEALERS.includes(sealer))
      return fail("sealer_other_domain", index);
  }

  const fromDomain = fromDomainOf(mail.headers);
  return {
    ok: true,
    check: {
      sealer: sealerDomain,
      sender_verified:
        fromDomain !== null &&
        dmarcPassed(valueOf(service.results), fromDomain),
    },
  };
}

/** The d= of a set's seal, in lower case; "" if it has none. */
function sealDomainOf(set: ArcSet): string {
  return (parseTags(valueOf(set.seal))?.get("d") ?? "").toLowerCase();
}

/**
 * The ARC sets in order of instance, 1 to N, or why they cannot be used: an
 * instance is missing or has more or less than one field of each kind.
 */
function arcSets(
  headers: readonly HeaderField[],
): ArcSet[] | "no_sets" | "malformed" | "too_long" {
  const byInstance = new Map<
    number,
    Partial<Record<keyof ArcSet, HeaderField[]>>
  >();
  const kinds: Record<string, keyof ArcSet> = {
    "arc-seal": "seal",
    "arc-message-signature": "signature",
    "arc-authentication-results": "results",
  };
  for (const field of headers) {
    const kind = kinds[field.name.toLowerCase()];
    if (kind === undefined) continue;
    const instance = instanceOf(field, kind);
    if (instance === null) return "malformed";
    const set = byInstance.get(instance) ?? {};
    set[kind] = [...(set[kind] ?? []), field];
    byInstance.set(instance, set);
  }
  const count = byInstance.size;
  if (count === 0) return "no_sets";
  if (count > ARC_MAX_SETS) return "too_long";
  const sets: ArcSet[] = [];
  for (let i = 1; i <= count; i += 1) {
    const set = byInstance.get(i);
    const seal = set?.seal;
    const signature = set?.signature;
    const results = set?.results;
    if (
      seal?.length !== 1 ||
      signature?.length !== 1 ||
      results?.length !== 1 ||
      seal[0] === undefined ||
      signature[0] === undefined ||
      results[0] === undefined
    )
      return "malformed";
    sets.push({ seal: seal[0], signature: signature[0], results: results[0] });
  }
  return sets;
}

function instanceOf(field: HeaderField, kind: keyof ArcSet): number | null {
  const value = valueOf(field);
  // ARC-Authentication-Results starts with "i=N;" and goes on as
  // Authentication-Results, which is not a tag list.
  const text =
    kind === "results"
      ? (/^\s*(i\s*=\s*\d+)\s*;/.exec(value)?.[1] ?? "")
      : value;
  const i = parseTags(text)?.get("i");
  if (i === undefined || !/^\d{1,2}$/.test(i)) return null;
  return Number(i);
}

/**
 * What the seal of the last set signs: the fields of every set up to it, in
 * order of instance, results then signature then seal, with relaxed
 * canonicalization. The last seal is signed without its b= value.
 * See RFC 8617, 5.1.1.
 */
function sealedData(sets: readonly ArcSet[]): string {
  const parts: string[] = [];
  for (const [index, set] of sets.entries()) {
    const last = index === sets.length - 1;
    parts.push(canonicalHeader(set.results, "relaxed"));
    parts.push(canonicalHeader(set.signature, "relaxed"));
    parts.push(
      canonicalHeader(
        last ? signatureWithoutValue(set.seal) : set.seal,
        "relaxed",
      ),
    );
  }
  return parts.join("\r\n");
}

/**
 * Whether Authentication-Results say DMARC passed for the From domain.
 * Comments in parentheses are dropped first, so text in them cannot count.
 */
export function dmarcPassed(results: string, fromDomain: string): boolean {
  const text = results
    .replace(/\r\n(?=[ \t])/g, "")
    .replace(/\([^()]*\)/g, " ");
  for (const part of text.split(";")) {
    const words = part.trim().split(/\s+/);
    if (words[0]?.toLowerCase() !== "dmarc=pass") continue;
    const from = words
      .find((word) => word.toLowerCase().startsWith("header.from="))
      ?.slice("header.from=".length)
      .toLowerCase()
      .replace(/\.$/, "");
    if (from === fromDomain) return true;
  }
  return false;
}
