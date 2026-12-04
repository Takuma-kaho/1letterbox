// Standalone zero-JS SSR pages for login, OAuth agent consent, errors, and
// the fallback approvals view. Styled to match the SPA popup cards and design
// tokens in docs/04_design/01_external/11_ui_design.md.
// Text comes from the locale files. Every value is escaped.
import { messageBody, screenText, type Locale } from "../../shared/i18n";

const STYLE = `
*{box-sizing:border-box;margin:0}
html,body{min-height:100%}
body{display:flex;align-items:center;justify-content:center;padding:20px;background:#fafafa;color:#000;
font:14px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;max-width:400px;
padding:28px 24px;border:1px solid #d4d4d8;border-radius:16px;background:#fff;text-align:center}
.brand{font-size:13px;font-weight:600;color:#71717a;letter-spacing:-0.01em}
.button{display:inline-flex;align-items:center;justify-content:center;min-height:38px;padding:8px 18px;
border:1px solid #000;border-radius:8px;background:#000;color:#fff;font-family:inherit;font-size:14px;font-weight:500;line-height:1.4;
text-decoration:none;cursor:pointer;transition:background-color 120ms cubic-bezier(.2,0,0,1)}
.button:hover{background:#27272a;border-color:#27272a}
.button.secondary{background:#fff;color:#000;border-color:#e4e4e7}
.button.secondary:hover{background:#ececef;border-color:#e4e4e7}
.row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;width:100%;margin-top:4px}
.note{font-size:13px;color:#52525b}
.note[role="alert"]{width:100%;padding:10px 12px;border:1px solid #fcd34d;border-radius:8px;
background:#fffbeb;color:#b45309;text-align:left}
.note[role="status"]{width:100%;padding:10px 12px;border:1px solid #e4e4e7;border-radius:8px;
background:#f4f4f5;color:#000;text-align:left}
h1{font-size:18px;font-weight:600;letter-spacing:-0.01em}
.item{display:flex;flex-direction:column;gap:6px;width:100%;padding:14px 0;border-top:1px solid #e4e4e7;text-align:left}
`;

/**
 * Headers for every page: no framing, no sniffing, no referrer to other
 * sites, and only the inline style. The referrer policy must not be
 * no-referrer: with it, browsers send `Origin: null` on a form post, and the
 * consent decision, which checks the Origin, would always be refused.
 */
export const PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Cache-Control": "no-store",
};

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** A whole page around the given body, which must already be escaped. */
export function page(locale: Locale, body: string): string {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>1LetterBox</title>
<style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

/** S01: one button to log in with GitHub, and the error when there is one. */
export function loginPage(
  locale: Locale,
  loginHref: string,
  errorId: "E01" | "E02" | null,
): string {
  const error =
    errorId === null
      ? ""
      : `<p class="note" role="alert">${escapeHtml(messageBody(locale, errorId))}</p>`;
  return page(
    locale,
    `<p class="brand">1LetterBox</p>${error}<a class="button" href="${escapeHtml(loginHref)}">${escapeHtml(screenText(locale, "login.github"))}</a>`,
  );
}

/**
 * The page where the user allows an agent to connect: the agent's name as it
 * gave it, where the tokens will be sent, and two buttons. The name is not
 * verified, so the user must judge it. A warning is shown when the tokens go
 * to an app on this device, since any local app could be listening.
 */
export function consentPage(
  locale: Locale,
  consent: {
    client_name: string;
    redirect_host: string;
    redirect_is_loopback: boolean;
    handle: string;
  },
): string {
  const loopback = consent.redirect_is_loopback
    ? `<p class="note" role="alert">${escapeHtml(screenText(locale, "consent.loopback"))}</p>`
    : "";
  return page(
    locale,
    `<p class="brand">1LetterBox</p>
<p><strong>${escapeHtml(consent.client_name)}</strong></p>
<p class="note">${escapeHtml(consent.redirect_host)}</p>${loopback}
<form method="post" action="/oauth/authorize" class="row">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
<button class="button secondary" name="decision" value="deny">${escapeHtml(screenText(locale, "consent.deny"))}</button>
<button class="button" name="decision" value="allow">${escapeHtml(screenText(locale, "consent.allow"))}</button>
</form>`,
  );
}

/** A page for a request that cannot go on (a broken or expired authorization request). */
export function errorPage(locale: Locale): string {
  return page(
    locale,
    `<p class="note" role="alert">${escapeHtml(messageBody(locale, "E02"))}</p>`,
  );
}

/** One request on the approval page. Every value is escaped when shown. */
export type ApprovalView = {
  approval_id: string;
  agent_name: string;
  kind: string;
  service: string | null;
  address: string | null;
  sender_verified: boolean | null;
  operation: string | null;
  details: { name: string; value: string }[];
  expires_at: string;
};

/**
 * S04 at its smallest, until the screens are built: the waiting requests,
 * each with approve and reject, and a message after a decision. It never
 * shows a code. Plain forms, no script.
 */
export function approvalsPage(
  locale: Locale,
  approvals: readonly ApprovalView[],
  notice: string | null,
): string {
  const top =
    notice === null
      ? ""
      : `<p class="note" role="status">${escapeHtml(notice)}</p>`;
  const items =
    approvals.length === 0
      ? `<p class="note">${escapeHtml(screenText(locale, "approvals.empty"))}</p>`
      : approvals.map((item) => approvalItem(locale, item)).join("");
  return page(
    locale,
    `<h1>${escapeHtml(screenText(locale, "approvals.title"))}</h1>${top}${items}`,
  );
}

function approvalItem(locale: Locale, item: ApprovalView): string {
  const line = (key: string, value: string | null) =>
    value === null
      ? ""
      : `<p class="note">${escapeHtml(screenText(locale, key))}: ${escapeHtml(value)}</p>`;
  const warning =
    item.sender_verified === false
      ? `<p class="note" role="alert"><strong>${escapeHtml(messageBody(locale, "W03"))}</strong></p>`
      : "";
  const details = item.details
    .map(
      (d) =>
        `<p class="note">${escapeHtml(d.name)}: ${escapeHtml(d.value)}</p>`,
    )
    .join("");
  return `<section class="item">
<p><strong>${escapeHtml(item.agent_name)}</strong> · ${escapeHtml(screenText(locale, `approvals.kind.${item.kind}`))}</p>
${warning}${line("approvals.operation", item.operation)}${line("approvals.service", item.service)}${line("approvals.address", item.address)}${details}${line("approvals.expires", item.expires_at)}
<form method="post" action="/approvals" class="row">
<input type="hidden" name="approval_id" value="${escapeHtml(item.approval_id)}">
<button class="button secondary" name="decision" value="reject">${escapeHtml(screenText(locale, "approvals.reject"))}</button>
<button class="button" name="decision" value="approve">${escapeHtml(screenText(locale, "approvals.approve"))}</button>
</form>
</section>`;
}
