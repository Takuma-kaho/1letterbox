// Hosted sign-in never requests Gmail or persists provider credentials.
import { z } from "zod";
import type { Identity, Provider } from "../shared/contract";

function client(env: Env, provider: Provider) {
  const google = provider === "google";
  const id = google ? env.GOOGLE_CLIENT_ID : env.GITHUB_CLIENT_ID;
  const secret = google ? env.GOOGLE_CLIENT_SECRET : env.GITHUB_CLIENT_SECRET;
  if (!id || !secret) throw Error("Login unavailable");
  return {
    google,
    id,
    secret,
    redirect_uri: env.HOSTED_APP_ORIGIN + "/auth/return/" + provider,
  };
}
export function signInUrl(
  env: Env,
  provider: Provider,
  state: string,
  challenge: string,
  adding = false,
) {
  const { google, id, redirect_uri } = client(env, provider);
  const url = new URL(
    google
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : "https://github.com/login/oauth/authorize",
  );
  url.search = new URLSearchParams({
    client_id: id,
    redirect_uri,
    state,
    response_type: "code",
    scope: google ? "openid email" : "read:user user:email",
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(google || adding ? { prompt: "select_account" } : {}),
  }).toString();
  return url.href;
}
async function json(url: string, init: RequestInit) {
  const result = await fetch(url, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw Error("Provider unavailable");
  return result.json();
}
export async function exchangeIdentity(
  env: Env,
  provider: Provider,
  code: string,
  code_verifier: string,
): Promise<Identity> {
  const { google, id, secret, redirect_uri } = client(env, provider);
  const headers = { Accept: "application/json", "User-Agent": "1LetterBox" };
  const { access_token } = z.object({ access_token: z.string().min(1) }).parse(
    await json(
      google
        ? "https://oauth2.googleapis.com/token"
        : "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers,
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          redirect_uri,
          code,
          code_verifier,
          grant_type: "authorization_code",
        }),
      },
    ),
  );
  const auth = {
    headers: { ...headers, Authorization: "Bearer " + access_token },
  };
  if (google) {
    const info = z
      .object({
        sub: z.string().min(1),
        email: z.email().nullish(),
        email_verified: z.boolean().optional(),
      })
      .parse(
        await json("https://openidconnect.googleapis.com/v1/userinfo", auth),
      );
    return {
      provider,
      subject: info.sub,
      email: info.email_verified ? (info.email ?? null) : null,
    };
  }
  const profile = z
    .object({ id: z.int().positive() })
    .parse(await json("https://api.github.com/user", auth));
  const emails = z
    .array(
      z.object({
        email: z.string(),
        verified: z.boolean(),
        primary: z.boolean(),
      }),
    )
    .parse(await json("https://api.github.com/user/emails", auth));
  return {
    provider,
    subject: String(profile.id),
    email:
      emails.find(
        (e) => e.primary && e.verified && z.email().safeParse(e.email).success,
      )?.email ?? null,
  };
}

export async function sendProof(env: Env, email: string, code: string) {
  if (!env.EMAIL || !env.HOSTED_CONTACT_FROM)
    throw Error("Contact check unavailable");
  await env.EMAIL.send({
    from: z.email().parse(env.HOSTED_CONTACT_FROM),
    to: z.email().parse(email),
    subject: "1LetterBox verification / 確認コード",
    text: code + "\nValid for 10 minutes. / 有効期限は10分です。",
  });
}

export async function sendExpiryNotice(
  env: Env,
  email: string,
  count: number,
  first: number,
) {
  if (!env.EMAIL || !env.HOSTED_CONTACT_FROM)
    throw Error("Contact unavailable");
  await env.EMAIL.send({
    from: z.email().parse(env.HOSTED_CONTACT_FROM),
    to: z.email().parse(email),
    subject: "1LetterBox · メールの削除予定 / Upcoming deletion",
    text: `7日以内に${count}件が保存期限を迎えます。必要なメールは設定のデータ管理から書き出してください。\n${count} messages expire within 7 days. Export your data from Settings before the first deletion.\n${new Date(first).toISOString()}`,
  });
}
