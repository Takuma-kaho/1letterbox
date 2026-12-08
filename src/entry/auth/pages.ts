// Standalone zero-JS SSR pages for login, OAuth agent consent, errors, and
// privacy policy. Login, consent, and error pages share one Pure White popup
// card shell over the 3-breakpoint responsive sky-and-postbox background,
// matching the SPA modal cards in docs/04_design/01_external/11_ui_design.md.
// Text comes from the locale files. Every value is escaped.
import { messageBody, screenText, type Locale } from "../../shared/i18n";

const STYLE = `
*{box-sizing:border-box;margin:0}
html,body{min-height:100%}
body{position:relative;display:flex;align-items:center;justify-content:center;min-height:100dvh;padding:24px 20px;background:#fafafa;color:#09090b;
font:14px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Sans","Hiragino Kaku Gothic ProN",Meiryo,sans-serif;-webkit-font-smoothing:antialiased}
body.scenic{background-color:#3ba2f4;background-image:url("/login-bg-desktop.jpg");background-size:cover;background-position:center bottom;background-repeat:no-repeat}
@media (min-aspect-ratio:3/4) and (max-aspect-ratio:11/8){body.scenic{background-image:url("/login-bg-tablet.jpg")}}
@media (max-aspect-ratio:3/4){body.scenic{background-image:url("/login-bg-mobile.jpg");padding:20px 16px 12dvh}}
body.scenic::before{content:"";position:fixed;inset:0;pointer-events:none;background:radial-gradient(circle at 50% 45%,rgba(255,255,255,.03) 0%,rgba(12,46,92,.09) 100%)}
@keyframes cardEnter{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
main.card{position:relative;z-index:1;width:100%;max-width:384px;border-radius:18px;background:#fff;border:1px solid rgba(228,228,231,.92);
box-shadow:0 24px 60px rgba(15,23,42,.2),0 4px 14px rgba(15,23,42,.08);overflow:hidden;text-align:center;animation:cardEnter 240ms cubic-bezier(.22,1,.36,1)}
.card-body{display:flex;flex-direction:column;align-items:center;gap:14px;padding:28px 26px 22px}
.card-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 22px;background:#fafafa;border-top:1px solid #f4f4f5;font-size:12px;color:#71717a}
.card-footer a{color:#52525b;text-decoration:none}
.card-footer a:hover{color:#09090b;text-decoration:underline}
.brand{display:inline-flex;align-items:center;gap:9px;font-size:18px;font-weight:700;color:#09090b;letter-spacing:-0.02em;line-height:1.2}
.brand-icon{display:block;flex-shrink:0}
.sub{font-size:13px;color:#71717a;line-height:1.5}
.button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:42px;padding:0 18px;
border:1px solid #18181b;border-radius:11px;background:#18181b;color:#fff;font-family:inherit;font-size:13.5px;font-weight:600;letter-spacing:-0.01em;line-height:1.4;
text-decoration:none;cursor:pointer;box-shadow:0 2px 6px rgba(24,24,27,.16);transition:background-color 140ms ease,border-color 140ms ease,transform 140ms ease}
.button.full{width:100%}
.btn-icon{display:block;flex-shrink:0}
.button:hover{background:#27272a;border-color:#27272a;transform:translateY(-1px)}
.button.secondary{background:#fff;color:#18181b;border-color:#e4e4e7;box-shadow:none}
.button.secondary:hover{background:#f4f4f5;border-color:#d4d4d8;transform:none}
.consent-form{display:flex;flex-direction:column;align-items:stretch;gap:12px;width:100%}
.row{display:flex;gap:10px;width:100%;margin-top:2px}
.row .button{flex:1}
.agent-box{display:flex;flex-direction:column;gap:2px;width:100%;padding:11px 14px;border-radius:12px;background:#fafafa;border:1px solid #f0f0f2;text-align:center}
.agent-name{font-size:15px;font-weight:700;color:#09090b;letter-spacing:-0.015em;word-break:break-word}
.agent-host{font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;color:#71717a;word-break:break-all}
.note{font-size:12.5px;color:#52525b}
.note[role="alert"]{width:100%;padding:10px 12px;border:1px solid #fcd34d;border-radius:10px;background:#fffbeb;color:#b45309;font-size:12.5px;line-height:1.45;text-align:left}
fieldset{display:flex;flex-direction:column;gap:6px;width:100%;padding:0;border:0;text-align:left}
legend{margin-bottom:6px;font-size:12px;color:#71717a;line-height:1.45}
.choice{display:flex;align-items:center;gap:9px;padding:9px 11px;border:1px solid #e4e4e7;border-radius:10px;background:#fff;font-size:13px;color:#18181b;cursor:pointer;transition:border-color 120ms ease,background-color 120ms ease}
.choice:hover{background:#fafafa;border-color:#d4d4d8}
.choice:has(input:checked){border-color:#18181b;background:#fafafa;font-weight:600}
.choice input{margin:0;accent-color:#18181b;flex-shrink:0}
main.doc{display:flex;flex-direction:column;align-items:stretch;gap:14px;width:100%;max-width:640px;padding:28px 26px;border:1px solid #e4e4e7;border-radius:16px;background:#fff;text-align:left}
main.doc .brand{font-size:14px;color:#71717a}
h1{font-size:18px;font-weight:600}
@media (max-width:420px){.card-body{padding:24px 20px 18px}.card-footer{padding:10px 18px}}
@media (prefers-reduced-motion:reduce){main.card{animation:none}.button{transition:none}}
`;

/**
 * Headers for every page: no framing, no sniffing, no referrer to other
 * sites, same-origin images, and only the inline style. The referrer policy
 * must not be no-referrer: with it, browsers send `Origin: null` on a form
 * post, and the consent decision, which checks the Origin, would always be
 * refused.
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

const BRAND_CARD_HTML =
  '<p class="brand"><img class="brand-icon" src="/logo.png" width="28" height="28" alt=""><span>1LetterBox</span></p>';

const BRAND_DOC_HTML =
  '<p class="brand"><img class="brand-icon" src="/logo.png" width="18" height="18" alt=""><span>1LetterBox</span></p>';

/**
 * A whole page around the given body, which must already be escaped. A "card"
 * page renders the shared scenic sky background + Pure White popup shell; a
 * "doc" page is wider and left-aligned for reading text such as privacy.
 */
export function page(
  locale: Locale,
  body: string,
  kind: "card" | "doc" = "card",
): string {
  const bodyAttr = kind === "card" ? ' class="scenic"' : "";
  const main = kind === "doc" ? '<main class="doc">' : '<main class="card">';
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" href="/icon-192.png"><title>1LetterBox</title>
<style>${STYLE}</style></head><body${bodyAttr}>${main}${body}</main></body></html>`;
}

/** Shared Pure White popup layout used by login, OAuth consent, and error pages. */
function authCardPage(
  locale: Locale,
  content: string,
  footerLabel: string,
): string {
  return page(
    locale,
    `<div class="card-body">${BRAND_CARD_HTML}${content}</div>
<footer class="card-footer"><span>${escapeHtml(footerLabel)}</span><a href="/privacy">${escapeHtml(screenText(locale, "privacy.title"))}</a></footer>`,
    "card",
  );
}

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
  return authCardPage(
    locale,
    `<p class="sub">${escapeHtml(screenText(locale, "login.subtitle"))}</p>${error}<a class="button full" href="${escapeHtml(loginHref)}">${GITHUB_MARK_SVG}<span>${escapeHtml(screenText(locale, "login.github"))}</span></a>`,
    screenText(locale, "login.ownerOnly"),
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
    `<label class="choice"><input type="radio" name="agent" value="${escapeHtml(value)}"${checked ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`;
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
  return authCardPage(
    locale,
    `<div class="agent-box"><p class="agent-name">${escapeHtml(consent.client_name)}</p><p class="agent-host">${escapeHtml(consent.redirect_host)}</p></div>${loopback}
<form method="post" action="/oauth/authorize" class="consent-form">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
${agents}
<div class="row">
<button class="button secondary" name="decision" value="deny">${escapeHtml(screenText(locale, "consent.deny"))}</button>
<button class="button" name="decision" value="allow">${escapeHtml(screenText(locale, "consent.allow"))}</button>
</div>
</form>`,
    screenText(locale, "consent.title"),
  );
}

/** A page for a request that cannot go on (a broken or expired authorization request). */
export function errorPage(locale: Locale): string {
  return authCardPage(
    locale,
    `<p class="note" role="alert">${escapeHtml(messageBody(locale, "E02"))}</p>`,
    screenText(locale, "login.ownerOnly"),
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
    `${BRAND_DOC_HTML}
<h1>${escapeHtml(screenText(locale, "privacy.title"))}</h1>
${paragraphs}`,
    "doc",
  );
}
