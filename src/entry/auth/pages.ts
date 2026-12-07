// Standalone zero-JS SSR pages for login, OAuth agent consent, and errors.
// Styled to match the SPA popup cards and design tokens in
// docs/04_design/01_external/11_ui_design.md.
// Text comes from the locale files. Every value is escaped.
import { messageBody, screenText, type Locale } from "../../shared/i18n";

const STYLE = `
*{box-sizing:border-box;margin:0}
html,body{min-height:100%}
body{display:flex;align-items:center;justify-content:center;padding:20px;background:#fafafa;color:#000;
font:14px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;max-width:400px;
padding:28px 24px;border:1px solid #d4d4d8;border-radius:16px;background:#fff;text-align:center}
.brand{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:#71717a;letter-spacing:-0.01em}
.brand-icon{display:block;flex-shrink:0}
.button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:38px;padding:8px 18px;
border:1px solid #000;border-radius:8px;background:#000;color:#fff;font-family:inherit;font-size:14px;font-weight:500;line-height:1.4;
text-decoration:none;cursor:pointer;transition:background-color 120ms cubic-bezier(.2,0,0,1)}
.btn-icon{display:block;flex-shrink:0}
.button:hover{background:#27272a;border-color:#27272a}
.button.secondary{background:#fff;color:#000;border-color:#e4e4e7}
.button.secondary:hover{background:#ececef;border-color:#e4e4e7}
.row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;width:100%;margin-top:4px}
.note{font-size:13px;color:#52525b}
.note[role="alert"]{width:100%;padding:10px 12px;border:1px solid #fcd34d;border-radius:8px;
background:#fffbeb;color:#b45309;text-align:left}
main.doc{max-width:640px;align-items:stretch;text-align:left}
fieldset{width:100%;padding:0;border:0;text-align:left}
legend{margin-bottom:6px;font-size:13px;color:#52525b}
.choice{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;margin-top:6px;cursor:pointer}
.choice input{margin:0}
h1{font-size:18px;font-weight:600}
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
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'",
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

/**
 * A whole page around the given body, which must already be escaped. A
 * "doc" page is wider and left-aligned, for reading text.
 */
export function page(
  locale: Locale,
  body: string,
  kind: "card" | "doc" = "card",
): string {
  const main = kind === "doc" ? '<main class="doc">' : "<main>";
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" href="/icon-192.png"><title>1LetterBox</title>
<style>${STYLE}</style></head><body>${main}${body}</main></body></html>`;
}

const BRAND_MARK_HTML =
  '<p class="brand"><img class="brand-icon" src="/logo.png" width="18" height="18" alt=""><span>1LetterBox</span></p>';

const GITHUB_MARK_SVG =
  '<svg class="btn-icon" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>';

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
    `${BRAND_MARK_HTML}${error}<a class="button" href="${escapeHtml(loginHref)}">${GITHUB_MARK_SVG}<span>${escapeHtml(screenText(locale, "login.github"))}</span></a>`,
  );
}

/**
 * The page where the user allows an agent to connect: the agent's name as it
 * gave it, where the tokens will be sent, and two buttons. The name is not
 * verified, so the user must judge it. A warning is shown when the tokens go
 * to an app on this device, since any local app could be listening.
 * When agents exist, the user may pick one to reconnect instead of
 * registering a new one; a new agent is chosen at first.
 */
export function consentPage(
  locale: Locale,
  consent: {
    client_name: string;
    redirect_host: string;
    redirect_is_loopback: boolean;
    handle: string;
    agents: readonly { agent_id: string; name: string; suspended: boolean }[];
  },
): string {
  const loopback = consent.redirect_is_loopback
    ? `<p class="note" role="alert">${escapeHtml(screenText(locale, "consent.loopback"))}</p>`
    : "";
  const choice = (value: string, label: string, checked: boolean) =>
    `<label class="choice"><input type="radio" name="agent" value="${escapeHtml(value)}"${checked ? " checked" : ""}>${escapeHtml(label)}</label>`;
  const agents =
    consent.agents.length === 0
      ? ""
      : `<fieldset><legend>${escapeHtml(screenText(locale, "consent.reconnectHelp"))}</legend>
${choice("new", screenText(locale, "consent.asNew"), true)}
${consent.agents
  .map((a) =>
    choice(
      a.agent_id,
      screenText(
        locale,
        a.suspended ? "consent.asExistingSuspended" : "consent.asExisting",
      ).replaceAll("{agent}", a.name),
      false,
    ),
  )
  .join("\n")}
</fieldset>`;
  return page(
    locale,
    `${BRAND_MARK_HTML}
<p><strong>${escapeHtml(consent.client_name)}</strong></p>
<p class="note">${escapeHtml(consent.redirect_host)}</p>${loopback}
<form method="post" action="/oauth/authorize" class="row">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
${agents}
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

const PRIVACY_PARAGRAPHS = [
  "privacy.owner",
  "privacy.data",
  "privacy.google",
  "privacy.stop",
] as const;

/**
 * The privacy policy, open without logging in. Google asks for its URL
 * before the sign-in settings used for sending can be published.
 */
export function privacyPage(locale: Locale): string {
  const paragraphs = PRIVACY_PARAGRAPHS.map(
    (key) => `<p>${escapeHtml(screenText(locale, key))}</p>`,
  ).join("\n");
  return page(
    locale,
    `${BRAND_MARK_HTML}
<h1>${escapeHtml(screenText(locale, "privacy.title"))}</h1>
${paragraphs}`,
    "doc",
  );
}
