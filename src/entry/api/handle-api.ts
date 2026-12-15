// The screen API at /api/ops/{operation}, attachment download at
// /api/attachments/{attachment_id}, avatar fetch at /api/avatars/{agent_id},
// and signed sanitized HTML mail frames at /api/mail-html/{mail_id}.
// A successful export_data is answered with the export file instead of JSON.
// Operations use POST JSON with Origin + login cookie checks through
// runOperation; attachment downloads verify the login cookie and force safe
// attachment disposition headers; mail HTML frames verify a short-lived HMAC
// token and return an independent CSP so safe inline styles render while the
// SPA stays on `style-src 'self'`.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」,
// docs/04_design/01_external/10_operation_list.md「2-3. 権限と設定」, and
// docs/04_design/02_internal/04_screen_detail.md「3-3. S11 メール」
import { edition } from "../../shared/tenant";
import { runExport } from "../../ops/settings/export-data";
import { downloadAvatar } from "../../ops/agents/manage-agents";
import {
  downloadAttachment,
  downloadMailHtml,
} from "../../ops/mails/manage-mails";
import { runOperation } from "../../ops/core/run-operation";
import { SESSION_COOKIE, cookieValue } from "../auth/cookies";

const OPS_PREFIX = "/api/ops/";
const ATTACHMENTS_PREFIX = "/api/attachments/";
const AVATARS_PREFIX = "/api/avatars/";
const MAIL_HTML_PREFIX = "/api/mail-html/";

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

function attachmentDisposition(name: string): string {
  const cleaned = name
    .replaceAll("\r", "")
    .replaceAll("\n", "")
    .replaceAll("/", "_")
    .replaceAll("\\", "_")
    .trim();
  const safeUtf8 = cleaned === "" ? "attachment" : cleaned;
  const ascii =
    safeUtf8
      .replace(/[^A-Za-z0-9._ -]/g, "_")
      .replaceAll('"', "_")
      .trim() || "attachment";
  const encoded = encodeURIComponent(safeUtf8).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

async function handleAttachmentDownload(
  request: Request,
  env: Env,
  attachmentId: string,
): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }
  if (attachmentId === "" || attachmentId.includes("/")) {
    return new Response(null, { status: 404 });
  }
  const outcome = await downloadAttachment(env, {
    session_token: cookieValue(request, SESSION_COOKIE),
    attachment_id: attachmentId,
  });
  switch (outcome.kind) {
    case "unauthorized":
      return new Response(null, { status: 401 });
    case "not_found":
      return new Response(null, { status: 404 });
    case "ok":
      return new Response(toArrayBuffer(outcome.bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": attachmentDisposition(outcome.name),
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Cache-Control": "no-store",
        },
      });
  }
}

async function handleAvatarDownload(
  request: Request,
  env: Env,
  agentId: string,
  hasVersion: boolean,
): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }
  if (agentId === "" || agentId.includes("/")) {
    return new Response(null, { status: 404 });
  }
  const outcome = await downloadAvatar(env, {
    session_token: cookieValue(request, SESSION_COOKIE),
    agent_id: agentId,
  });
  switch (outcome.kind) {
    case "unauthorized":
      return new Response(null, { status: 401 });
    case "not_found":
      return new Response(null, { status: 404 });
    case "ok":
      return new Response(toArrayBuffer(outcome.bytes), {
        status: 200,
        headers: {
          "Content-Type": outcome.mime,
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Cache-Control":
            hasVersion && edition(env) === "self-hosted"
              ? "private, max-age=31536000, immutable"
              : "no-store",
        },
      });
  }
}

async function handleMailHtmlDownload(
  request: Request,
  env: Env,
  mailId: string,
  params: URLSearchParams,
): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }
  if (mailId === "" || mailId.includes("/")) {
    return new Response(null, { status: 404 });
  }
  const outcome = await downloadMailHtml(env, {
    mail_id: mailId,
    images: params.get("images"),
    exp: params.get("exp"),
    sig: params.get("sig"),
  });
  switch (outcome.kind) {
    case "unauthorized":
      return new Response(null, { status: 401 });
    case "not_found":
      return new Response(null, { status: 404 });
    case "ok":
      return new Response(outcome.html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": outcome.allow_images
            ? "default-src 'none'; img-src https: http:; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
            : "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Cache-Control": "no-store",
        },
      });
  }
}

/** Serve one screen API request. */
export async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(ATTACHMENTS_PREFIX)) {
    return handleAttachmentDownload(
      request,
      env,
      url.pathname.slice(ATTACHMENTS_PREFIX.length),
    );
  }
  if (url.pathname.startsWith(AVATARS_PREFIX)) {
    return handleAvatarDownload(
      request,
      env,
      url.pathname.slice(AVATARS_PREFIX.length),
      url.searchParams.has("v"),
    );
  }
  if (url.pathname.startsWith(MAIL_HTML_PREFIX)) {
    return handleMailHtmlDownload(
      request,
      env,
      url.pathname.slice(MAIL_HTML_PREFIX.length),
      url.searchParams,
    );
  }
  if (!url.pathname.startsWith(OPS_PREFIX))
    return new Response(null, { status: 404 });
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  const call = {
    channel: "api",
    session_token: cookieValue(request, SESSION_COOKIE),
    origin: request.headers.get("Origin"),
    host_origin: url.origin,
    input,
  } as const;
  const operation = url.pathname.slice(OPS_PREFIX.length);
  const outcome =
    operation === "export_data"
      ? await runExport(env, call)
      : await runOperation(env, { ...call, operation });
  switch (outcome.kind) {
    case "file":
      // The export file (FL2). Only a successful export_data answers this way.
      return new Response(outcome.stream, {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": attachmentDisposition(outcome.name),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      });
    case "result":
      return Response.json(outcome.result, {
        headers: { "Cache-Control": "no-store" },
      });
    case "unauthorized":
      return new Response(null, { status: 401 });
    case "forbidden":
      return new Response(null, { status: 403 });
    case "failed":
      return new Response(null, { status: 500 });
  }
}
