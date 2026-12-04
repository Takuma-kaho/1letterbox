// Reading a raw mail into what the later stages use: the sender, subject,
// text, links, a few headers, and attachments. HTML is turned into text, and
// each link keeps both the text shown and the real target.
// See docs/04_design/02_internal/03_processing_logic.md「3-3. 怪しい印」 and
// 「3-4. 取り出しと保存（store）」
import PostalMime from "postal-mime";

export type MailLink = { text: string; href: string };
export type MailAttachment = { name: string; type: string; bytes: Uint8Array };

export type MailContent = {
  /** The From address in lower case, or "" when there is no single address. */
  from: string;
  /** The display name of the sender, as written by the sender. */
  from_name: string;
  subject: string;
  text: string;
  /** Original HTML body if the email included one, before sanitization. */
  html?: string | null;
  links: MailLink[];
  message_id: string | null;
  in_reply_to: string | null;
  references: string[];
  /** A bulk mail (a list or a newsletter): it has List-Unsubscribe or Precedence bulk/list. */
  is_bulk: boolean;
  /** Sent by a system, not a person: Auto-Submitted, or a no-reply sender. */
  is_automatic: boolean;
  attachments: MailAttachment[];
};

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'\])]+/gi;

export async function parseMailContent(raw: Uint8Array): Promise<MailContent> {
  const email = await PostalMime.parse(raw, {
    attachmentEncoding: "arraybuffer",
  });
  const header = (key: string) =>
    email.headers.find((h) => h.key === key)?.value.trim() ?? null;
  const from =
    email.from !== undefined && email.from.group === undefined
      ? email.from.address.trim().toLowerCase()
      : "";
  const html = email.html === undefined ? null : htmlToText(email.html);
  const text = email.text ?? html?.text ?? "";
  const links = dedupeLinks([...(html?.links ?? []), ...linksInText(text)]);
  const precedence = header("precedence")?.toLowerCase() ?? "";
  const autoSubmitted = header("auto-submitted")?.toLowerCase() ?? "no";
  return {
    from,
    from_name:
      email.from !== undefined && email.from.group === undefined
        ? email.from.name
        : "",
    subject: email.subject ?? "",
    text,
    html: email.html ?? null,
    links,
    message_id: email.messageId ?? null,
    in_reply_to: email.inReplyTo ?? null,
    references: (email.references ?? "").split(/\s+/).filter((id) => id !== ""),
    is_bulk:
      header("list-unsubscribe") !== null ||
      header("list-id") !== null ||
      precedence === "bulk" ||
      precedence === "list",
    is_automatic:
      autoSubmitted !== "no" ||
      /^(no-?reply|do-?not-?reply|mailer-daemon)@/.test(from),
    attachments: email.attachments
      .filter((a) => a.disposition !== "inline" && a.related !== true)
      .map((a) => ({
        name: a.filename ?? "attachment",
        type: a.mimeType,
        bytes: toBytes(a.content),
      })),
  };
}

/**
 * HTML as plain text. Scripts, styles and the head are dropped. A link keeps
 * its target next to its text as "text (url)", so codes and login links in
 * targets can be found and hidden like any other text.
 */
export function htmlToText(html: string): { text: string; links: MailLink[] } {
  const links: MailLink[] = [];
  let text = html
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(
    /<a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi,
    (
      _whole: string,
      _quoted: string,
      double: string | undefined,
      single: string | undefined,
      bare: string | undefined,
      innerHtml: string,
    ) => {
      const href = decodeEntities(double ?? single ?? bare ?? "").trim();
      const inner = collapse(decodeEntities(stripTags(innerHtml)));
      if (!/^https?:\/\//i.test(href)) return inner;
      links.push({ text: inner, href });
      return inner === "" || inner === href
        ? ` ${href} `
        : `${inner} (${href})`;
    },
  );
  text = text
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/table)\b[^>]*>/gi, "\n")
    .replace(/<(p|div|li|tr|h[1-6])\b[^>]*>/gi, "\n");
  text = decodeEntities(stripTags(text))
    .split("\n")
    .map((line) => collapse(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, links };
}

function linksInText(text: string): MailLink[] {
  return [...text.matchAll(URL_IN_TEXT)].map((m) => ({
    text: m[0],
    href: m[0],
  }));
}

function dedupeLinks(links: MailLink[]): MailLink[] {
  const seen = new Set<string>();
  return links.filter((link) => {
    const key = `${link.text}\u0000${link.href}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

function collapse(text: string): string {
  return text.replace(/[ \t\u00a0]+/g, " ").trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X"))
        return safeCodePoint(Number.parseInt(name.slice(2), 16), whole);
      if (name.startsWith("#"))
        return safeCodePoint(Number.parseInt(name.slice(1), 10), whole);
      return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
    },
  );
}

function safeCodePoint(code: number, fallback: string): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : fallback;
}

function toBytes(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof content === "string") return new TextEncoder().encode(content);
  return content instanceof Uint8Array ? content : new Uint8Array(content);
}
