// DNS over HTTPS, to read the public keys that DKIM signatures point at.
// Keys are remembered for a while, so the same key is not looked up for every
// mail. A lookup that fails returns null: the caller treats the sender as not
// verified.
// See docs/04_design/02_internal/02_external_interface.md「10. DNS（署名の確認）」
import { z } from "zod";
import { systemClock } from "../shared/clock";
import { DNS_CACHE_MS, DNS_TIMEOUT_MS } from "../shared/config";

const RESOLVER_URL = "https://cloudflare-dns.com/dns-query";
const TXT_TYPE = 16;

const DnsJson = z.object({
  Status: z.number().int(),
  Answer: z
    .array(z.object({ type: z.number().int(), data: z.string() }))
    .optional(),
});

/** Look up TXT records. Returns their texts, or null if the lookup failed. */
export type TxtLookup = (name: string) => Promise<string[] | null>;

const cache = new Map<string, { records: string[]; expires_at: number }>();

/** TXT records of a name, through DNS over HTTPS. */
export const lookupTxt: TxtLookup = async (name) => {
  const now = systemClock.now();
  const cached = cache.get(name);
  if (cached !== undefined && cached.expires_at > now) return cached.records;
  try {
    const url = `${RESOLVER_URL}?name=${encodeURIComponent(name)}&type=TXT`;
    const response = await fetch(url, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(DNS_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const parsed = DnsJson.safeParse(await response.json());
    // Status 0 is NOERROR. Anything else (for example NXDOMAIN) has no key.
    if (!parsed.success || parsed.data.Status !== 0) return null;
    const records = (parsed.data.Answer ?? [])
      .filter((answer) => answer.type === TXT_TYPE)
      .map((answer) => joinTxtStrings(answer.data));
    cache.set(name, { records, expires_at: now + DNS_CACHE_MS });
    return records;
  } catch {
    return null;
  }
};

/**
 * A TXT record comes as one or more quoted strings ("v=DKIM1; " "p=...").
 * Join them into one text, without the quotes and escapes.
 */
export function joinTxtStrings(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) =>
    (match[1] ?? "").replace(/\\(.)/g, "$1"),
  );
  return parts.length === 0 ? data : parts.join("");
}
