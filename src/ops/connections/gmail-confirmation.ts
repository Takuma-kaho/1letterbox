// Reading Gmail's forwarding confirmation mail, which Gmail sends to a new
// forward address before it forwards anything. Gmail now sends only a link
// to confirm with; older mails carry a code. The link is shown to the user
// on the screen (I15) to open, or the code (I11) to type into Gmail.
// Only a mail signed by google.com from Gmail's forwarding sender counts.
// Anything else goes on as personal mail, so a mail that only looks like the
// confirmation cannot put a code on the screen.
// See docs/04_design/02_internal/03_processing_logic.md「3-1. 受け付け（emailの入口）」
import { isSenderVerified, type KeyLookup } from "../receive/dkim";
import { parseMailContent } from "../receive/mail-content";

/** The sender of Gmail's forwarding confirmation mail. */
const GMAIL_FORWARDING_SENDER = "forwarding-noreply@google.com";

/**
 * "(#123456789)" at the start of the subject, in every language Gmail uses.
 * Some languages write the brackets full-width: "（#123456789）".
 */
const CODE_IN_SUBJECT = /[(（]#(\d{6,12})[)）]/;
/** The code in the body, after a word for "code", when the subject has none. */
const CODE_IN_TEXT = /(?:code|コード)\D{0,20}(\d{6,12})\b/i;
/** Gmail's link that confirms the forwarding ("vf-"); "uf-" cancels it instead. */
const CONFIRM_LINK_IN_TEXT = /https:\/\/mail\.google\.com\/mail\/vf-[^\s<>"']+/;
/** Longest confirm link kept; Gmail's are a few hundred characters. */
const MAX_CONFIRM_LINK = 2048;

/**
 * Whether a value is Gmail's link that confirms forwarding: https, Gmail's
 * host, and the "vf-" path only. Checked again whenever it is shown, so only
 * this link ever reaches the screen as a link.
 */
export function isGmailConfirmLink(value: string): boolean {
  if (value.length > MAX_CONFIRM_LINK || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.hostname === "mail.google.com" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.pathname.startsWith("/mail/vf-")
  );
}

export type GmailConfirmation =
  /** The link to open, to confirm in Gmail. */
  | { kind: "link"; link: string }
  /** The code to type into Gmail, from older confirmation mails. */
  | { kind: "code"; code: string }
  /** Gmail's confirmation, but for another Gmail account than the one connected. */
  | { kind: "other_account" }
  | { kind: "not_confirmation" };

/**
 * Whether a raw mail is Gmail's forwarding confirmation for the personal
 * address, and its link (or code) if it is. The link wins when both are there:
 * Gmail's settings no longer take a code.
 */
export async function readGmailConfirmation(
  raw: Uint8Array,
  personalAddress: string,
  deps: { lookupTxt: KeyLookup; now: number },
): Promise<GmailConfirmation> {
  const content = await parseMailContent(raw);
  if (content.from !== GMAIL_FORWARDING_SENDER)
    return { kind: "not_confirmation" };
  if (!(await isSenderVerified(raw, deps))) return { kind: "not_confirmation" };
  const found = CONFIRM_LINK_IN_TEXT.exec(content.text)?.[0];
  const link =
    found !== undefined && isGmailConfirmLink(found) ? found : undefined;
  const code =
    CODE_IN_SUBJECT.exec(content.subject)?.[1] ??
    CODE_IN_TEXT.exec(content.text)?.[1];
  if (link === undefined && code === undefined)
    return { kind: "not_confirmation" };
  // Someone who learned the forward address could add it in their own Gmail.
  // Their code must not be shown as if it were for the connected address.
  const said = `${content.subject}\n${content.text}`.toLowerCase();
  if (!said.includes(personalAddress.toLowerCase()))
    return { kind: "other_account" };
  if (link !== undefined) return { kind: "link", link };
  return code === undefined
    ? { kind: "not_confirmation" }
    : { kind: "code", code };
}
