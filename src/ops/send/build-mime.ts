// Building the whole mail (RFC 5322 with MIME) for sending from a personal
// address, where the mail service takes a finished mail rather than fields.
// Plain text only; attachments make it multipart/mixed. Text that is not
// ASCII is encoded, so the mail stays 7-bit.
// See docs/04_design/02_internal/03_processing_logic.md「7. メールを送る（`send_mail`）」 and
// docs/04_design/02_internal/02_external_interface.md「6-2. 送る」
import {
  buildThreadingHeaders,
  type OutgoingEmailPayload,
} from "../../external/email-service";

const CRLF = "\r\n";
const LINE_LENGTH = 76;
/** Bytes of text per encoded word, so each word stays within 75 characters. */
const WORD_BYTES = 45;

export type MimeMail = OutgoingEmailPayload & {
  message_id: string;
  /** When it is sent (ms). */
  date: number;
  /** Separates the parts; random, so it never appears in the content. */
  boundary: string;
};

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function wrapped(text: string): string {
  const lines: string[] = [];
  for (let i = 0; i < text.length; i += LINE_LENGTH)
    lines.push(text.slice(i, i + LINE_LENGTH));
  return lines.join(CRLF);
}

function isPlainAscii(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text);
}

/** A header value, as encoded words (RFC 2047) when it is not plain ASCII. */
export function encodeHeaderText(text: string): string {
  if (isPlainAscii(text)) return text;
  const encoder = new TextEncoder();
  const words: string[] = [];
  let chunk = "";
  // Split by characters, never inside one, so each word decodes alone.
  for (const char of text) {
    if (encoder.encode(chunk + char).length > WORD_BYTES) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk !== "") words.push(chunk);
  return words
    .map((word) => `=?UTF-8?B?${base64(encoder.encode(word))}?=`)
    .join(`${CRLF} `);
}

/** A file name for Content-Disposition, in RFC 2231 form when it is not plain ASCII. */
function fileNameParam(name: string): string {
  if (isPlainAscii(name))
    return `filename="${name.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
  const encoded = Array.from(new TextEncoder().encode(name), (byte) => {
    const c = String.fromCharCode(byte);
    return /[A-Za-z0-9.\-_~]/.test(c)
      ? c
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
  return `filename*=UTF-8''${encoded}`;
}

/** The date in RFC 5322 form, in UTC. */
function mailDate(ms: number): string {
  return new Date(ms).toUTCString().replace("GMT", "+0000");
}

function textPart(text: string): string {
  return [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapped(base64(new TextEncoder().encode(text))),
  ].join(CRLF);
}

/** The whole mail, with CRLF line ends. */
export function buildMime(mail: MimeMail): string {
  const headers = [
    `From: ${mail.from}`,
    `To: ${mail.to.join(", ")}`,
    ...(mail.cc !== undefined && mail.cc.length > 0
      ? [`Cc: ${mail.cc.join(", ")}`]
      : []),
    `Subject: ${encodeHeaderText(mail.subject)}`,
    `Date: ${mailDate(mail.date)}`,
    `Message-ID: ${mail.message_id}`,
    ...Object.entries(
      buildThreadingHeaders(mail.in_reply_to, mail.references) ?? {},
    ).map(([name, value]) => `${name}: ${value}`),
    "MIME-Version: 1.0",
  ];
  const attachments = mail.attachments ?? [];
  if (attachments.length === 0)
    return [...headers, textPart(mail.text)].join(CRLF) + CRLF;

  const parts = [
    textPart(mail.text),
    ...attachments.map((file) =>
      [
        `Content-Type: ${file.type}`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; ${fileNameParam(file.filename)}`,
        "",
        wrapped(base64(file.content)),
      ].join(CRLF),
    ),
  ];
  return (
    [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${mail.boundary}"`,
      "",
      ...parts.map((part) => `--${mail.boundary}${CRLF}${part}`),
      `--${mail.boundary}--`,
    ].join(CRLF) + CRLF
  );
}
