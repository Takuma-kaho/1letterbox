// The approval page at its smallest, until the screens are built.
//   GET  /approvals  the waiting requests (or /login first)
//   POST /approvals  the user's decision on one, then back to the list (PRG)
// Like the API, decisions go through the common flow (runOperation), which
// checks the login and that the post comes from this app's own page.
// After a decision, only the message ID and the request ID go in the URL;
// names are looked up again, so nothing about the request is in the URL.
// See docs/04_design/02_internal/04_screen_detail.md「1-2. 方針」 and「3-4. S04 承認」
import { z } from "zod";
import { runOperation, type OperationCall } from "../../ops/run-operation";
import { pickLocale, messageBody, type Locale } from "../../shared/i18n";
import { ApprovalId } from "../../shared/ids";
import { SCREEN_MESSAGE_IDS } from "../../shared/messages";
import { SESSION_COOKIE, cookieValue } from "./cookies";
import { PAGE_HEADERS, approvalsPage, errorPage } from "./pages";

export const APPROVALS_PATH = "/approvals";

const ListData = z.object({
  approvals: z.array(
    z.object({
      approval_id: z.string(),
      agent_name: z.string(),
      kind: z.string(),
      service: z.string().nullable(),
      address: z.string().nullable(),
      sender_verified: z.boolean().nullable(),
      operation: z.string().nullable(),
      details: z.array(z.object({ name: z.string(), value: z.string() })),
      expires_at: z.string(),
    }),
  ),
  about_agent: z.string().nullable(),
});

/** Serve the approval page. Returns null for other paths. */
export async function handleApprovals(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== APPROVALS_PATH) return null;
  const locale = pickLocale(request.headers.get("Accept-Language"));
  const sessionToken = cookieValue(request, SESSION_COOKIE);

  if (request.method === "GET") {
    const about = ApprovalId.safeParse(url.searchParams.get("about"));
    const outcome = await runOperation(env, {
      ...call(sessionToken, url, "list_approvals"),
      // A page load only reads, and browsers send no Origin with it. Other
      // sites cannot read or frame the page (PAGE_HEADERS).
      origin: url.origin,
      input: about.success ? { about: about.data } : {},
    });
    switch (outcome.kind) {
      case "unauthorized":
        return redirect(`/login?return=${encodeURIComponent(APPROVALS_PATH)}`);
      case "forbidden":
        return new Response(null, { status: 403 });
      case "failed":
        return failed(locale);
      case "result": {
        if (outcome.result.status === "rate_limited")
          return tooMany(outcome.result.retry_after);
        const data = ListData.safeParse(outcome.result.data);
        if (outcome.result.status !== "ok" || !data.success)
          return failed(locale);
        const message = SCREEN_MESSAGE_IDS.find(
          (id) => id === url.searchParams.get("message"),
        );
        const notice =
          message === undefined
            ? null
            : messageBody(locale, message).replaceAll(
                "{agent}",
                data.data.about_agent ?? "",
              );
        return new Response(
          approvalsPage(locale, data.data.approvals, notice),
          {
            headers: PAGE_HEADERS,
          },
        );
      }
    }
  }

  if (request.method === "POST") {
    // The decision must come from this app's own page and a current login.
    const origin = request.headers.get("Origin");
    if (origin !== url.origin || sessionToken === null)
      return new Response(null, { status: 403 });
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return new Response(null, { status: 400 });
    }
    const approvalId = ApprovalId.safeParse(form.get("approval_id"));
    const decision = form.get("decision");
    if (
      !approvalId.success ||
      (decision !== "approve" && decision !== "reject")
    )
      return new Response(null, { status: 400 });
    const outcome = await runOperation(env, {
      ...call(sessionToken, url, decision),
      origin,
      input: { approval_id: approvalId.data },
    });
    switch (outcome.kind) {
      case "unauthorized":
        return redirect(`/login?return=${encodeURIComponent(APPROVALS_PATH)}`);
      case "forbidden":
        return new Response(null, { status: 403 });
      case "failed":
        return failed(locale);
      case "result": {
        if (outcome.result.status === "rate_limited")
          return tooMany(outcome.result.retry_after);
        const message = SCREEN_MESSAGE_IDS.find(
          (id) => id === outcome.result.message_id,
        );
        return redirect(
          message === undefined
            ? APPROVALS_PATH
            : `${APPROVALS_PATH}?message=${message}&about=${approvalId.data}`,
          303,
        );
      }
    }
  }
  return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
}

function call(
  sessionToken: string | null,
  url: URL,
  operation: string,
): Omit<Extract<OperationCall, { channel: "api" }>, "origin" | "input"> {
  return {
    channel: "api",
    session_token: sessionToken,
    host_origin: url.origin,
    operation,
  };
}

/** Too many calls from this login: try again later, as the API would say. */
function tooMany(retryAfter: number | undefined): Response {
  return new Response(null, {
    status: 429,
    headers: {
      "Retry-After": String(retryAfter ?? 60),
      "Cache-Control": "no-store",
    },
  });
}

function failed(locale: Locale): Response {
  return new Response(errorPage(locale), {
    status: 500,
    headers: PAGE_HEADERS,
  });
}

function redirect(location: string, status = 302): Response {
  return new Response(null, {
    status,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}
