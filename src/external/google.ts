// Google, for sending from a personal Gmail address. The user signs in with
// Google and allows sending only; the app keeps the long-lived refresh token
// and trades it for a short-lived access token each time it sends.
// See docs/04_design/02_internal/02_external_interface.md「6. Gmail」
import { z } from "zod";
import { errorNameOf, logEvent } from "../shared/logger";

const TIMEOUT_MS = 10_000;

export const GOOGLE_AUTHORIZE_URL =
  "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

/** Sending only, and the account's address to check it is the connected one. */
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GOOGLE_SCOPES = ["openid", "email", GMAIL_SEND_SCOPE] as const;

const CodeTokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().default(""),
});
const UserInfo = z.object({
  email: z.string().min(3),
  email_verified: z.boolean(),
});

export type GoogleApp = { client_id: string; client_secret: string };

export type GoogleGrant =
  | { kind: "ok"; account: string; refresh_token: string }
  /** Google refused the code. */
  | { kind: "refused" }
  /** The user signed in but did not allow sending (Google lets them untick it). */
  | { kind: "no_send_scope" };

/**
 * Exchange the code from Google's callback for the account's address and a
 * refresh token. Throws if Google cannot be reached or answers in a wrong form.
 */
export async function grantFromCode(
  app: GoogleApp,
  input: { code: string; redirect_uri: string; code_verifier: string },
): Promise<GoogleGrant> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.client_id,
      client_secret: app.client_secret,
      code: input.code,
      code_verifier: input.code_verifier,
      grant_type: "authorization_code",
      redirect_uri: input.redirect_uri,
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // Google answers 400 for a code it does not accept.
  if (response.status === 400) return { kind: "refused" };
  if (!response.ok) throw new Error("Google token request failed.");
  const tokens = CodeTokens.parse(await response.json());
  if (!tokens.scope.split(" ").includes(GMAIL_SEND_SCOPE))
    return { kind: "no_send_scope" };
  // The sign-in always asks for consent, so a refresh token comes with it.
  if (tokens.refresh_token === undefined) return { kind: "refused" };

  const info = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!info.ok) throw new Error("Google userinfo request failed.");
  const user = UserInfo.parse(await info.json());
  // An address Google has not verified cannot show who signed in.
  if (!user.email_verified) return { kind: "refused" };
  return {
    kind: "ok",
    account: user.email.toLowerCase(),
    refresh_token: tokens.refresh_token,
  };
}

// ---------------------------------------------------------------------------
// Sending (docs/04_design/02_internal/02_external_interface.md「6-2. 送る」)
// ---------------------------------------------------------------------------

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const UPLOAD_SEND_URL =
  "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media";
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 500;

const RefreshedToken = z.object({ access_token: z.string().min(1) });

export type GmailSendOutcome =
  | { kind: "unknown" }
  | { kind: "sent" }
  /** The refresh token no longer works: access was taken back, the password changed, and so on. */
  | { kind: "disconnected" }
  | { kind: "failed" };

/** Sends a built mail from a personal Gmail address. Stubbed in tests. */
export type PersonalSender = {
  send(input: {
    refresh_token: string;
    /** The whole mail, as built (RFC 5322). */
    raw: string;
    /** Use the upload path, for a mail with attachments. */
    large: boolean;
  }): Promise<GmailSendOutcome>;
};

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** Whether Google may answer differently if asked again a little later. */
function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** A PersonalSender backed by the Gmail API. */
export function gmailSender(
  app: GoogleApp,
  options: { hosted?: boolean; sleep?: (ms: number) => Promise<void> } = {},
): PersonalSender {
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function accessToken(
    refreshToken: string,
  ): Promise<
    | { kind: "ok"; token: string }
    | { kind: "disconnected" }
    | { kind: "failed" }
  > {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: app.client_id,
        client_secret: app.client_secret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Google answers 400 invalid_grant for a refresh token that was taken back.
    if (response.status === 400 || response.status === 401)
      return { kind: "disconnected" };
    if (!response.ok) return { kind: "failed" };
    return {
      kind: "ok",
      token: RefreshedToken.parse(await response.json()).access_token,
    };
  }

  return {
    async send(input) {
      let dispatched = false;
      try {
        const access = await accessToken(input.refresh_token);
        if (access.kind !== "ok") return access;
        const token = access.token;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
          dispatched = true;
          const response = await fetch(
            input.large ? UPLOAD_SEND_URL : SEND_URL,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": input.large
                  ? "message/rfc822"
                  : "application/json",
              },
              body: input.large
                ? input.raw
                : JSON.stringify({ raw: base64Url(input.raw) }),
              redirect: "manual",
              signal: AbortSignal.timeout(TIMEOUT_MS),
            },
          );
          if (response.ok) return { kind: "sent" };
          if (response.status === 401) return { kind: "disconnected" };
          if (options.hosted && response.status >= 500)
            return { kind: "unknown" };
          if (
            !options.hosted &&
            attempt < MAX_RETRIES &&
            isRetryable(response.status)
          ) {
            await sleep(RETRY_DELAY_MS * (attempt + 1));
            continue;
          }
          logEvent("gmail_send_failed", { http_status: response.status });
          return { kind: "failed" };
        }
        return { kind: "failed" };
      } catch (error) {
        if (options.hosted && dispatched) return { kind: "unknown" };
        logEvent("gmail_send_failed", { error_name: errorNameOf(error) });
        return { kind: "failed" };
      }
    },
  };
}
