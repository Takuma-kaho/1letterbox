// Standalone zero-JS SSR pages for login, OAuth agent consent, errors, and
// privacy policy. Login, logout, consent, and error pages share one Pure White popup
// card shell over the same blue gradient as the website signup screen,
// matching the SPA modal cards in docs/04_design/01_external/11_ui_design.md.
// Text comes from the locale files. Every value is escaped.
import { messageBody, screenText, type Locale } from "../../shared/i18n";

const STYLE = `
*{box-sizing:border-box;margin:0}
html,body{min-height:100%}
body{position:relative;display:flex;align-items:center;justify-content:center;min-height:100dvh;padding:24px 20px;background:#fafafa;color:#09090b;
font:14px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Sans","Hiragino Kaku Gothic ProN",Meiryo,sans-serif;-webkit-font-smoothing:antialiased}
body.auth{isolation:isolate}
@media (max-aspect-ratio:3/4){body.auth{padding:20px 16px 12dvh}}
/* Match .bgA in site/public/assets/auth.css. Serve the grain locally for img-src 'self'. */
.auth-bg{position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none;background:
radial-gradient(34% 40% at 16% 74%,rgba(255,255,255,.85),rgba(255,255,255,0) 70%),
radial-gradient(40% 34% at 86% 22%,rgba(255,255,255,.7),rgba(255,255,255,0) 70%),
linear-gradient(170deg,#3c86e8 0%,#79b3f3 48%,#cfe4fb 100%)}
.auth-bg::before{content:"";position:absolute;inset:-20%;background:
radial-gradient(20% 16% at 30% 62%,rgba(255,255,255,.65),transparent 70%),
radial-gradient(24% 18% at 72% 38%,rgba(255,255,255,.5),transparent 70%);
filter:blur(16px);animation:drift 30s ease-in-out infinite alternate}
@keyframes drift{to{transform:translate(5%,-3%)}}
.auth-bg::after{content:"";position:absolute;inset:0;opacity:.55;mix-blend-mode:overlay;background-image:url("/auth-grain.svg")}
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
.owner-title{margin-top:7px;font-size:19px;letter-spacing:-.04em}
.button.owner-login{min-height:46px;color:#131316;background:#fff;border-color:#dedee5}
.button.owner-login:hover{background:#f7f8fb;border-color:#c8cbd3}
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
.choice small{margin-left:auto;font-size:11.5px;color:#a1a1aa;font-weight:400;flex-shrink:0}
.other-agents{width:100%}
.other-agents[open]{margin-bottom:4px}
.other-agents summary{display:inline-flex;align-items:center;gap:6px;padding:4px 2px;font-size:12px;color:#71717a;cursor:pointer;list-style:none;user-select:none;transition:color 120ms ease}
.other-agents summary::-webkit-details-marker{display:none}
.other-agents summary::before{content:"";width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);transition:transform 140ms ease;margin-left:2px;flex-shrink:0}
.other-agents[open] summary::before{transform:rotate(45deg) translateY(-1.5px)}
.other-agents summary:hover{color:#18181b}
.other-agents summary:focus-visible{outline:2px solid #18181b;outline-offset:2px;border-radius:4px}
.other-agents:has(input:checked) summary{color:#18181b;font-weight:600}
.other-list{display:flex;flex-direction:column;gap:6px;margin-top:6px;margin-left:4px;padding-left:10px;border-left:1.5px solid #e4e4e7}
.name-field{display:flex;flex-direction:column;gap:4px;width:100%;text-align:left;font-size:12px;color:#71717a}
.name-field input{width:100%;min-height:38px;padding:0 11px;border:1px solid #e4e4e7;border-radius:10px;font:inherit;font-size:13.5px;color:#09090b;background:#fff}
.name-field input:focus{outline:none;border-color:#18181b}
.new-choice{display:flex;flex-direction:column;gap:6px}
.new-choice .name-field,.new-choice .note{display:none}
.new-choice .name-field{padding:0 2px}
.new-choice:has(input[value="new"]:checked) .name-field{display:flex}
.new-choice:has(input[value="new"]:checked) .note{display:block}
main.doc{display:flex;flex-direction:column;align-items:stretch;gap:14px;width:100%;max-width:640px;padding:28px 26px;border:1px solid #e4e4e7;border-radius:16px;background:#fff;text-align:left}
main.doc .brand{font-size:14px;color:#71717a}
h1{font-size:18px;font-weight:600}
@media (max-width:420px){.card-body{padding:24px 20px 18px}.card-footer{padding:10px 18px}}
@media (prefers-reduced-motion:reduce){main.card,.auth-bg::before{animation:none}.button,.other-agents summary,.other-agents summary::before{transition:none}}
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
 * page renders the shared website gradient + Pure White popup shell; a
 * "doc" page is wider and left-aligned for reading text such as privacy.
 */
export function page(
  locale: Locale,
  body: string,
  kind: "card" | "doc" = "card",
): string {
  const shell =
    kind === "doc"
      ? '<body><main class="doc">'
      : '<body class="auth"><div class="auth-bg" aria-hidden="true"></div><main class="card">';
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" href="/icon-192.png"><title>1LetterBox</title>
<style>${STYLE}</style></head>${shell}${body}</main></body></html>`;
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
    `<h1 class="owner-title">${escapeHtml(screenText(locale, "login.title"))}</h1><p class="sub">${escapeHtml(screenText(locale, "login.subtitle"))}</p>${error}<a class="button full owner-login" href="${escapeHtml(loginHref)}">${GITHUB_MARK_SVG}<span>${escapeHtml(screenText(locale, "login.github"))}</span></a>`,
    screenText(locale, "common.selfHosted"),
  );
}

/** S01 after logging out: the same card says so, and logs in again from here. */
export function loggedOutPage(locale: Locale, loginHref: string): string {
  return authCardPage(
    locale,
    `<h1>${escapeHtml(screenText(locale, "loggedOut.title"))}</h1><p class="sub">${escapeHtml(screenText(locale, "loggedOut.body"))}</p><a class="button full" href="${escapeHtml(loginHref)}">${GITHUB_MARK_SVG}<span>${escapeHtml(screenText(locale, "loggedOut.again"))}</span></a>`,
    screenText(locale, "login.ownerOnly"),
  );
}

/** An agent the consent page offers to reconnect. */
export type ConsentAgent = {
  agent_id: string;
  name: string;
  suspended: boolean;
  /** Its login connection came from the app being allowed. */
  same_app: boolean;
};

/**
 * The page where the user allows an agent to connect: the name the app gave,
 * where the tokens will be sent, and two buttons. The name is not verified,
 * so the user must judge it. A warning is shown when the tokens go to an app
 * on this device, since any local app could be listening.
 *
 * One agent stands for one account of an app, and 1LetterBox cannot see the
 * account, so the user decides here, once per authorization:
 * - No agent yet: a name field for the new agent.
 * - Otherwise the user picks an agent to reconnect, or a new one with a name.
 *   Agents of the same app come first; agents of other apps are folded under
 *   a disclosure. When an agent of the same app exists, nothing is picked at
 *   first, so reconnecting does not create a duplicate by one careless press.
 * A new agent may not take the name of another, so two accounts of one app
 * can be told apart; a taken name brings the page back with a note.
 * The page has no script: the name field shows with CSS, and the browser
 * asks for a pick before Allow (Deny skips the check). The form's first
 * submit button is disabled, so Enter in the name field sends nothing.
 */
export function consentPage(
  locale: Locale,
  consent: {
    client_name: string;
    redirect_host: string;
    redirect_is_loopback: boolean;
    handle: string;
    /** Where the decision is posted: this path with the request's query. */
    action: string;
    /** The app's name, shown as an example of a new agent's name. */
    app_name: string;
    /**
     * The new agent's name field: its first value (empty when the app's name
     * is taken), and whether the name sent was taken by another agent.
     */
    name: { value: string; taken: boolean };
    agents: readonly ConsentAgent[];
    limit: number | null;
  },
): string {
  const loopback = consent.redirect_is_loopback
    ? `<p class="note" role="alert">${escapeHtml(screenText(locale, "consent.loopback"))}</p>`
    : "";
  const placeholder = screenText(locale, "consent.namePlaceholder").replaceAll(
    "{app}",
    consent.app_name,
  );
  const taken = consent.name.taken
    ? `<p class="note" role="alert">${escapeHtml(screenText(locale, "consent.nameTaken"))}</p>`
    : "";
  const nameField = `<label class="name-field"><span>${escapeHtml(screenText(locale, "consent.nameLabel"))}</span><input type="text" name="name" maxlength="50" value="${escapeHtml(consent.name.value)}" placeholder="${escapeHtml(placeholder)}"></label>${taken}`;
  let picker: string;
  if (consent.agents.length === 0) {
    picker = `<input type="hidden" name="agent" value="new">${nameField}`;
  } else {
    // Agents of the same app are the likely picks; fold other apps quietly.
    const sameAppAgents = consent.agents.filter((a) => a.same_app);
    const otherAppAgents = consent.agents.filter((a) => !a.same_app);
    const hasSameApp = sameAppAgents.length > 0;
    const choice = (
      value: string,
      label: string,
      note: string | null,
      isChecked: boolean,
    ) =>
      `<label class="choice"><input type="radio" name="agent" value="${escapeHtml(value)}" required${isChecked ? " checked" : ""}><span>${escapeHtml(label)}</span>${note === null ? "" : `<small>${escapeHtml(note)}</small>`}</label>`;
    const agentChoice = (a: ConsentAgent) =>
      choice(
        a.agent_id,
        a.name,
        a.suspended ? screenText(locale, "consent.suspendedNote") : null,
        false,
      );
    const sameRows = sameAppAgents.map(agentChoice).join("\n");
    const otherSection =
      otherAppAgents.length === 0
        ? ""
        : `<details class="other-agents"${consent.limit !== null ? " open" : ""}><summary>${escapeHtml(screenText(locale, "consent.otherAgents"))}</summary><div class="other-list">\n${otherAppAgents.map(agentChoice).join("\n")}\n</div></details>`;
    const newChoice =
      consent.limit !== null
        ? `<p class="note" role="alert">${escapeHtml(screenText(locale, "consent.limit").replace("{count}", String(consent.limit)))}</p>`
        : `<div class="new-choice">${choice("new", screenText(locale, "consent.asNew"), null, !hasSameApp || consent.name.taken)}${nameField}</div>`;
    const parts = [sameRows, otherSection, newChoice].filter(
      (part) => part !== "",
    );
    picker = `<fieldset><legend>${escapeHtml(screenText(locale, "consent.pickHelp"))}</legend>
${parts.join("\n")}
</fieldset>`;
  }
  return authCardPage(
    locale,
    `<div class="agent-box"><p class="agent-name">${escapeHtml(consent.client_name)}</p><p class="agent-host">${escapeHtml(consent.redirect_host)}</p></div>${loopback}
<form method="post" action="${escapeHtml(consent.action)}" class="consent-form">
<button type="submit" disabled hidden aria-hidden="true" tabindex="-1"></button>
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
${picker}
<div class="row">
<button class="button secondary" name="decision" value="deny" formnovalidate>${escapeHtml(screenText(locale, "consent.deny"))}</button>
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
  "privacy.sharing",
  "privacy.google",
  "privacy.stop",
  "privacy.retention",
  "privacy.cookies",
] as const;

/**
 * The privacy policy, open without logging in. Google asks for its URL
 * before the sign-in settings used for sending can be published.
 */
export function privacyPage(locale: Locale): string {
  const paragraphs = PRIVACY_PARAGRAPHS.map((key) => {
    const reference =
      key === "privacy.google"
        ? ' <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noreferrer">Google API Services User Data Policy</a>'
        : "";
    return `<p>${escapeHtml(screenText(locale, key))}${reference}</p>`;
  }).join("\n");
  return page(
    locale,
    `${BRAND_DOC_HTML}
<h1>${escapeHtml(screenText(locale, "privacy.title"))}</h1>
${paragraphs}`,
    "doc",
  );
}
