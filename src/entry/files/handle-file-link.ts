// The short-lived links to received files given to agents (/files/...). The
// link itself is the permission: it is signed with the app's key and works
// only until it expires. The file is always sent as a download, never shown,
// so a file that claims to be a web page cannot run in the app's origin.
// See docs/04_design/01_external/06_data_exchange.md「3-10. 受け取った添付ファイルの受け渡し」
import { FILE_LINK_PREFIX, readFileLink } from "../../shared/file-link";

/** Serve a file link. Null when the path is not a file link. */
export async function handleFileLink(
  request: Request,
  env: Pick<Env, "ENCRYPTION_KEY" | "FILES">,
  now: number,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(FILE_LINK_PREFIX)) return null;
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const link = await readFileLink(
    env.ENCRYPTION_KEY,
    pathname.slice(FILE_LINK_PREFIX.length),
    now,
  );
  // The same answer for a wrong, expired, or deleted file.
  const object = link === null ? null : await env.FILES.get(link.content_key);
  if (link === null || object === null)
    return new Response(null, { status: 404 });
  return fileResponse(object.body, link.name);
}

/** Both deployments serve downloads with the same restrictive headers. */
export function fileResponse(body: ReadableStream, name: string) {
  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}
