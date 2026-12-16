// The website's contact form (POST /api/contact): checks the fields, then
// sends them to the support inbox through Cloudflare Email Routing. The
// support address must be a verified destination of Email Routing, so the
// form can never mail anyone else. Replies go to the address the sender gave.
import { z } from "zod";

/** How the browser learns the outcome. */
type ContactResult =
  | { ok: true; id: string }
  | { ok: false; error: "invalid" | "limit" | "failed" };

export type ContactEnv = {
  /** Sends mail through Email Routing; only verified destinations accept it. */
  readonly CONTACT_MAIL: {
    send(builder: EmailMessageBuilder): Promise<EmailSendResult>;
  };
  /** The verified inbox the form goes to. A secret, kept out of the repository. */
  readonly CONTACT_TO: string;
  readonly CONTACT_FROM?: string;
  readonly HOSTED_APP_ORIGIN?: string;
  /** A few sends per minute per address, so the form cannot flood the inbox. */
  readonly CONTACT_LIMIT: RateLimit;
};

const FROM = "noreply@1letterbox.com";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

const KIND_LABELS = {
  usage: "使い方",
  billing: "料金・請求",
  bug: "不具合",
  other: "その他",
} as const;

const ContactFields = z.object({
  kind: z.enum(["usage", "billing", "bug", "other"]),
  // No line breaks in the name: it goes into the subject.
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\r\n]*$/),
  email: z.string().trim().email().max(254),
  body: z.string().trim().min(1).max(5000),
  agree: z.literal("on"),
  // A field people never see. Bots that fill every field are dropped.
  website: z.literal("").optional(),
});

function json(result: ContactResult, status = 200): Response {
  return new Response(JSON.stringify(result), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** A short number the sender can quote when they write again. */
function receiptId(): string {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return String((n[0] ?? 0) % 1_000_000).padStart(6, "0");
}

export async function handleContact(
  request: Request,
  env: ContactEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const from = env.HOSTED_APP_ORIGIN ? env.CONTACT_FROM : FROM;
  if (!from || !env.CONTACT_TO)
    return json({ ok: false, error: "failed" }, 503);
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.CONTACT_LIMIT.limit({ key: ip });
  if (!success) return json({ ok: false, error: "limit" }, 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: "invalid" }, 400);
  }
  const text = (key: string): string | undefined => {
    const value = form.get(key);
    return typeof value === "string" ? value : undefined;
  };
  const parsed = ContactFields.safeParse({
    kind: text("kind"),
    name: text("name"),
    email: text("email"),
    body: text("body"),
    agree: text("agree"),
    website: text("website"),
  });
  if (!parsed.success) return json({ ok: false, error: "invalid" }, 400);
  const fields = parsed.data;

  const image = form.get("image");
  const attachments: EmailAttachment[] = [];
  if (image instanceof File && image.size > 0) {
    if (!IMAGE_TYPES.includes(image.type) || image.size > MAX_IMAGE_BYTES) {
      return json({ ok: false, error: "invalid" }, 400);
    }
    attachments.push({
      disposition: "attachment",
      filename: image.name.replace(/[\r\n"]/g, "") || "screenshot",
      type: image.type,
      content: await image.arrayBuffer(),
    });
  }

  const id = receiptId();
  const kind = KIND_LABELS[fields.kind];
  try {
    await env.CONTACT_MAIL.send({
      from: { email: from, name: "1LetterBox お問い合わせ" },
      to: env.CONTACT_TO,
      replyTo: fields.email,
      subject: `[お問い合わせ #${id}] ${kind}：${fields.name}`,
      text: [
        `受付番号：#${id}`,
        `種類：${kind}`,
        `お名前：${fields.name}`,
        `返信先：${fields.email}`,
        "",
        fields.body,
        "",
        "—",
        "このメールに返信すると、問い合わせた人に届きます。",
      ].join("\n"),
      attachments,
    });
  } catch {
    return json({ ok: false, error: "failed" }, 502);
  }
  return json({ ok: true, id });
}
