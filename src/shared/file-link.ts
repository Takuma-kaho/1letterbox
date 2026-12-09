// Short-lived links to received files given to an agent, when files are given
// as links instead of in the tool result. A link names the stored file and is
// signed with the app's key, so the file can be served without a login and
// without looking anything up; it stops working when it expires.
// See docs/04_design/01_external/06_data_exchange.md「3-10. 受け取った添付ファイルの受け渡し」
import { z } from "zod";
import { signHmacHex, verifyHmacHex } from "./crypto";

/** Where links are served. */
export const FILE_LINK_PREFIX = "/files/";

const Payload = z.strictObject({
  /** Where the file is kept. */
  k: z.string().min(1),
  /** Its name and type, for the download. */
  n: z.string(),
  t: z.string(),
  /** When the link stops working (ms). */
  e: z.number().int(),
});
export type FileLinkPayload = {
  content_key: string;
  name: string;
  type: string;
  expires_at: number;
};

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replaceAll("-", "+").replaceAll("_", "/");
  try {
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The signed part keeps link signatures apart from other uses of the key. */
function signed(body: string): string {
  return `file-link:${body}`;
}

/** The path of a link to the file, valid until expires_at. */
export async function makeFileLinkPath(
  key: string,
  file: FileLinkPayload,
): Promise<string> {
  const body = toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        k: file.content_key,
        n: file.name,
        t: file.type,
        e: file.expires_at,
      }),
    ),
  );
  const signature = await signHmacHex(key, signed(body));
  return `${FILE_LINK_PREFIX}${body}.${signature}`;
}

/** The file a link names, or null when it is not one of ours or has expired. */
export async function readFileLink(
  key: string,
  token: string,
  now: number,
): Promise<FileLinkPayload | null> {
  const [body, signature, ...rest] = token.split(".");
  if (body === undefined || signature === undefined || rest.length > 0)
    return null;
  if (!(await verifyHmacHex(key, signed(body), signature))) return null;
  const bytes = fromBase64Url(body);
  if (bytes === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const parsed = Payload.safeParse(json);
  if (!parsed.success || parsed.data.e <= now) return null;
  return {
    content_key: parsed.data.k,
    name: parsed.data.n,
    type: parsed.data.t,
    expires_at: parsed.data.e,
  };
}
