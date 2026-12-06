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
<meta name="viewport" content="width=device-width,initial-scale=1"><title>1LetterBox</title>
<style>${STYLE}</style></head><body>${main}${body}</main></body></html>`;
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
    `<p class="brand">1LetterBox</p>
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
    `<p class="brand">1LetterBox</p>
<h1>${escapeHtml(screenText(locale, "privacy.title"))}</h1>
${paragraphs}`,
    "doc",
  );
}
