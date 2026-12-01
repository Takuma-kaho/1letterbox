// The minimal pages served before the screen app exists: login, and the
// page after login. Black and white, with as little text as possible, so
// they are easy to replace when the screens are built.
// Text comes from the locale files. Every value is escaped.
import { messageBody, screenText, type Locale } from "../../shared/i18n";

const STYLE = `
*{box-sizing:border-box;margin:0}
html,body{height:100%}
body{display:flex;align-items:center;justify-content:center;background:#fff;color:#000;
font:16px/1.5 system-ui,sans-serif}
main{display:flex;flex-direction:column;align-items:center;gap:16px;padding:24px;max-width:360px;text-align:center}
.button{display:inline-block;padding:12px 24px;border:1px solid #000;background:#000;color:#fff;
font:inherit;text-decoration:none;cursor:pointer}
.button.secondary{background:#fff;color:#000}
.row{display:flex;gap:12px}
.note{font-size:14px}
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
    `${error}<a class="button" href="${escapeHtml(loginHref)}">${escapeHtml(screenText(locale, "login.github"))}</a>`,
  );
}

/** The page after login, until the home screen exists. It is empty on purpose. */
export function homePlaceholder(locale: Locale): string {
  return page(locale, "");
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
    `<p><strong>${escapeHtml(consent.client_name)}</strong></p>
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
