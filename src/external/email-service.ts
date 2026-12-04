// Dedicated-address email sending via Cloudflare Email Service (send_email
// binding). Builds plain-text-only messages, caps References to Cloudflare's
// 100-entry limit, retries transient rate-limit failures, and returns the
// Cloudflare-assigned Message-ID.
// See docs/04_design/02_internal/02_external_interface.md「5. 専用アドレスからの送信（Email Service）」
import { errorNameOf, logEvent } from "../shared/logger";

const MAX_REFERENCES = 100;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 250;

export type OutgoingEmailAttachment = {
  filename: string;
  type: string;
  content: Uint8Array;
};

export type OutgoingEmailPayload = {
  from: string;
  to: readonly string[];
  cc?: readonly string[];
  subject: string;
  text: string;
  in_reply_to?: string | null;
  references?: readonly string[];
  attachments?: readonly OutgoingEmailAttachment[];
};

export type SendMailOutcome =
  { kind: "sent"; message_id: string } | { kind: "failed" };

/** Abstraction over Email Service so ops stay testable with a stub sender. */
export type EmailSender = {
  send(mail: OutgoingEmailPayload): Promise<SendMailOutcome>;
};

/** Wrap a non-empty Message-ID in angle brackets and strip control chars. */
export function normalizeMessageId(raw: string): string {
  const cleaned = raw.replaceAll("\r", "").replaceAll("\n", "").trim();
  if (cleaned === "") return "";
  if (cleaned.startsWith("<") && cleaned.endsWith(">")) return cleaned;
  return `<${cleaned.replace(/^<+|>+$/g, "")}>`;
}

/**
 * Build allowlisted threading headers for a reply. Message-ID is intentionally
 * omitted because Cloudflare Email Service generates it and rejects manual
 * Message-ID headers with E_HEADER_NOT_ALLOWED.
 */
export function buildThreadingHeaders(
  inReplyTo: string | null | undefined,
  references: readonly string[] | undefined,
): Record<string, string> | undefined {
  const headers: Record<string, string> = {};
  const replyId =
    inReplyTo === undefined || inReplyTo === null
      ? ""
      : normalizeMessageId(inReplyTo);
  if (replyId !== "") headers["In-Reply-To"] = replyId;

  const refList: string[] = [];
  const seen = new Set<string>();
  for (const entry of references ?? []) {
    const normalized = normalizeMessageId(entry);
    if (normalized === "" || seen.has(normalized)) continue;
    seen.add(normalized);
    refList.push(normalized);
  }
  if (replyId !== "" && !seen.has(replyId)) {
    refList.push(replyId);
  }
  if (refList.length > 0) {
    // Keep the most recent entries within Cloudflare's 100-reference limit.
    headers.References = refList.slice(-MAX_REFERENCES).join(" ");
  }
  return Object.keys(headers).length === 0 ? undefined : headers;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

function isRetryableSendError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const text = `${error.name} ${error.message}`.toLowerCase();
  return (
    text.includes("429") ||
    text.includes("rate") ||
    text.includes("throttl") ||
    text.includes("temporar") ||
    text.includes("try again")
  );
}

/** Build an EmailSender backed by Cloudflare's SendEmail Worker binding. */
export function cloudflareEmailSender(
  binding: SendEmail,
  options: {
    maxRetries?: number;
    retryDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): EmailSender {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  return {
    async send(mail: OutgoingEmailPayload): Promise<SendMailOutcome> {
      const headers = buildThreadingHeaders(mail.in_reply_to, mail.references);
      const attachments: EmailAttachment[] | undefined =
        mail.attachments === undefined || mail.attachments.length === 0
          ? undefined
          : mail.attachments.map((file) => ({
              disposition: "attachment",
              filename: file.filename,
              type: file.type,
              content: toArrayBuffer(file.content),
            }));
      const builder: EmailMessageBuilder = {
        from: mail.from,
        to: [...mail.to],
        ...(mail.cc !== undefined && mail.cc.length > 0
          ? { cc: [...mail.cc] }
          : {}),
        subject: mail.subject,
        // Plain text only: never generate HTML bodies.
        text: mail.text,
        ...(headers === undefined ? {} : { headers }),
        ...(attachments === undefined ? {} : { attachments }),
      };

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          const result = await binding.send(builder);
          return {
            kind: "sent",
            message_id: normalizeMessageId(result.messageId),
          };
        } catch (error) {
          if (attempt < maxRetries && isRetryableSendError(error)) {
            await sleep(retryDelayMs * (attempt + 1));
            continue;
          }
          logEvent("email_send_failed", { error_name: errorNameOf(error) });
          return { kind: "failed" };
        }
      }
      return { kind: "failed" };
    },
  };
}
