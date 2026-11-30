// GitHub, for the screen login. The user logs in with GitHub's OAuth, and the
// app reads which account logged in.
// See docs/04_design/02_internal/02_external_interface.md「9. GitHub」
import { z } from "zod";

const TIMEOUT_MS = 10_000;

export const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";

const TokenResponse = z.object({ access_token: z.string().min(1) });
const UserResponse = z.object({ login: z.string().min(1) });

export type GitHubApp = { client_id: string; client_secret: string };

/**
 * Exchange the code from GitHub's callback for the login name of the account.
 * Returns null if GitHub refused the code. Throws if GitHub cannot be reached.
 */
export async function loginNameFromCode(
  app: GitHubApp,
  input: { code: string; redirect_uri: string; code_verifier: string },
): Promise<string | null> {
  const tokenResponse = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: app.client_id,
      client_secret: app.client_secret,
      code: input.code,
      redirect_uri: input.redirect_uri,
      code_verifier: input.code_verifier,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!tokenResponse.ok) throw new Error("GitHub token request failed.");
  // A refused code comes back as 200 with an error field, so a missing token means refused.
  const token = TokenResponse.safeParse(await tokenResponse.json());
  if (!token.success) return null;

  const userResponse = await fetch(USER_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token.data.access_token}`,
      "User-Agent": "1letterbox",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!userResponse.ok) throw new Error("GitHub user request failed.");
  return UserResponse.parse(await userResponse.json()).login;
}
