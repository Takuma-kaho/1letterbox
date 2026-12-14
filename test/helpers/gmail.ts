// Made-up mails shaped like Gmail's forwarding confirmation, signed with a
// test key for google.com. No real mail content.
import type { KeyLookup } from "../../src/ops/receive/dkim";
import { newSigningKey, signMail } from "./dkim";

export const GMAIL_NOW = Date.UTC(2026, 11, 5);

/** Look up TXT records from a fixed table. */
export function lookupFrom(records: Record<string, string>): KeyLookup {
  return (name) => {
    const record = records[name];
    return Promise.resolve(record === undefined ? [] : [record]);
  };
}

/**
 * A confirmation mail for `account` with `code`, and the lookup that finds
 * its key. `domain` is the signing domain; `from` the sender. `subject` and
 * `body` replace Gmail's English ones.
 */
export async function gmailConfirmation(
  options: {
    account?: string;
    code?: string;
    from?: string;
    domain?: string;
    subject?: string;
    body?: string;
  } = {},
): Promise<{ raw: Uint8Array; lookupTxt: KeyLookup }> {
  const account = options.account ?? "someone@personal.example";
  const code = options.code ?? "123456789";
  const domain = options.domain ?? "google.com";
  const key = await newSigningKey();
  const raw = await signMail({
    key,
    headers: [
      `From: Gmail Team <${options.from ?? "forwarding-noreply@google.com"}>`,
      "To: fwd@agent.example.com",
      `Subject: ${options.subject ?? `(#${code}) Gmail Forwarding Confirmation - Receive Mail from ${account}`}`,
    ],
    body:
      options.body ??
      `${account} has requested to automatically forward mail to your email address.\r\nConfirmation code: ${code}\r\n`,
    tags: `v=1; a=ed25519-sha256; c=relaxed/relaxed; d=${domain}; s=sel; h=from:to:subject;`,
  });
  return {
    raw,
    lookupTxt: lookupFrom({ [`sel._domainkey.${domain}`]: key.record }),
  };
}
