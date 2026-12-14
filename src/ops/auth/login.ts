// The screen login with GitHub, and checking a login. These do not go
// through runOperation, because there is no logged-in caller yet.
// Only the account set at setup can log in. Logins are limited to 10 a
// minute per address, and every success and failure is recorded.
// See docs/04_design/01_external/07_security.md「4-1. ユーザー」 and
// docs/05_development/01_coding_rules.md「5-1. 守りに関わる決まり」
import type { Clock } from "../../shared/clock";
import { LOGIN_CALLS_PER_MINUTE, SESSION_TTL_MS } from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import {
  AuditLogId,
  SessionId,
  UserId,
  newId,
  randomPart,
} from "../../shared/ids";
import { errorNameOf, logEvent } from "../../shared/logger";
import {
  GITHUB_AUTHORIZE_URL,
  loginNameFromCode,
  type GitHubApp,
} from "../../external/github";
import { insertAuditLog } from "../../store/audit-logs";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import {
  findSessionByTokenHash,
  insertSession,
  touchSession,
} from "../../store/sessions";
import { getUser, insertUser } from "../../store/users";
import type { RateLimiter } from "../core/rate-limiter";

/** Length of the random login cookie value. */
const SESSION_TOKEN_LENGTH = 43;

export type LoginInput = {
  code: string;
  code_verifier: string;
  redirect_uri: string;
  /** Where the login came from, for the rate limit. */
  client_ip: string;
  device_name: string;
  /** The browser's language, for the user made at the first login. */
  locale: string;
};

export type LoginOutcome =
  | { kind: "ok"; session_token: string }
  /** Not the account set at setup, or GitHub refused the code (E01). */
  | { kind: "refused" }
  | { kind: "rate_limited" }
  /** GitHub could not be reached (E02). */
  | { kind: "failed" };

export type LoginDeps = {
  db: Db;
  clock: Clock;
  rateLimiter: RateLimiter;
  github: GitHubApp;
  /** The GitHub account set at setup. */
  allowed_login: string;
};

/** The GitHub page to send the browser to, to start a login. */
export function githubAuthorizeUrl(
  env: Env,
  input: { redirect_uri: string; state: string; code_challenge: string },
): string {
  const target = new URL(GITHUB_AUTHORIZE_URL);
  target.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  target.searchParams.set("redirect_uri", input.redirect_uri);
  target.searchParams.set("state", input.state);
  target.searchParams.set("code_challenge", input.code_challenge);
  target.searchParams.set("code_challenge_method", "S256");
  // No scope: reading the login name needs no extra permission.
  return target.toString();
}

/** Log in with the code from GitHub's callback. Runs inside the data store. */
export function completeGitHubLogin(
  env: Env,
  input: LoginInput,
): Promise<LoginOutcome> {
  return getDataStore(env).login(input);
}

/** Whether a login cookie value is a current login. Moves its expiry if it is. */
export function isLoggedIn(
  env: Env,
  sessionToken: string | null,
): Promise<boolean> {
  return sessionToken === null
    ? Promise.resolve(false)
    : getDataStore(env).checkSession(sessionToken);
}

/** completeGitHubLogin, inside the data store. */
export async function loginInStore(
  deps: LoginDeps,
  input: LoginInput,
): Promise<LoginOutcome> {
  if (
    deps.rateLimiter.take(`login:${input.client_ip}`, LOGIN_CALLS_PER_MINUTE) >
    0
  )
    return { kind: "rate_limited" };

  let login: string | null;
  try {
    login = await loginNameFromCode(deps.github, input);
  } catch (error) {
    logEvent("login_failed", { error_name: errorNameOf(error) });
    return { kind: "failed" };
  }

  const now = deps.clock.now();
  // GitHub login names do not depend on case.
  const allowed =
    deps.allowed_login !== "" &&
    login?.toLowerCase() === deps.allowed_login.toLowerCase();
  if (!allowed || login === null) {
    recordLogin(deps.db, now, "login_failed");
    return { kind: "refused" };
  }

  const token = randomPart(SESSION_TOKEN_LENGTH);
  const tokenHash = await sha256Hex(token);
  deps.db.transaction(() => {
    if (getUser(deps.db) === null) {
      insertUser(deps.db, {
        id: newId(UserId),
        github_login: login,
        locale: input.locale,
        retention_days: 90,
        display_name: null,
        avatar: null,
        created_at: now,
      });
    }
    insertSession(deps.db, {
      id: newId(SessionId),
      token_hash: tokenHash,
      device_name: input.device_name,
      last_used_at: now,
      expires_at: now + SESSION_TTL_MS,
    });
    recordLogin(deps.db, now, "login_succeeded");
  });
  return { kind: "ok", session_token: token };
}

/** isLoggedIn, inside the data store. */
export async function checkSessionInStore(
  deps: Pick<LoginDeps, "db" | "clock">,
  sessionToken: string,
): Promise<boolean> {
  const session = findSessionByTokenHash(
    deps.db,
    await sha256Hex(sessionToken),
  );
  const now = deps.clock.now();
  if (session === null || session.expires_at <= now) return false;
  touchSession(deps.db, session.id, now, now + SESSION_TTL_MS);
  return true;
}

function recordLogin(
  db: Db,
  at: number,
  action: "login_succeeded" | "login_failed",
): void {
  insertAuditLog(db, {
    id: newId(AuditLogId),
    at,
    actor: "user",
    agent_id: null,
    action,
    operation: null,
    result: action === "login_succeeded" ? "ok" : "refused",
    target_id: null,
  });
}
