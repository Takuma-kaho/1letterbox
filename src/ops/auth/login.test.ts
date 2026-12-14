import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeClock } from "../../../test/helpers/clock";
import { withDb } from "../../../test/helpers/db";
import { fakeGitHub } from "../../../test/helpers/github";
import { sha256Hex } from "../../shared/crypto";
import { SessionId, newId } from "../../shared/ids";
import type { Db } from "../../store/db";
import { findSessionByTokenHash, insertSession } from "../../store/sessions";
import { getUser } from "../../store/users";
import { checkSessionInStore, loginInStore, type LoginDeps } from "./login";
import { RateLimiter } from "../core/rate-limiter";

afterEach(() => {
  vi.restoreAllMocks();
});

const INPUT = {
  code: "test-code",
  code_verifier: "test-verifier",
  redirect_uri: "https://app.example/auth/github/callback",
  client_ip: "192.0.2.1",
  device_name: "Test browser",
  locale: "ja",
};

function deps(db: Db, overrides: Partial<LoginDeps> = {}): LoginDeps {
  const clock = new FakeClock();
  return {
    db,
    clock,
    rateLimiter: new RateLimiter(clock),
    github: {
      client_id: "test-client-id",
      client_secret: "test-client-secret",
    },
    allowed_login: "Test-Owner",
    ...overrides,
  };
}

const Actions = z.array(z.object({ action: z.string(), result: z.string() }));
function loginLogs(db: Db) {
  return db.all(
    Actions.element,
    `SELECT "action", result FROM audit_logs ORDER BY at`,
  );
}

describe("loginInStore", () => {
  it("logs in the account set at setup, ignoring case, and records it", async () => {
    const seen = fakeGitHub({ login: "test-owner" });
    const [outcome, user, logs, session] = await withDb(async (db) => {
      const result = await loginInStore(deps(db), INPUT);
      const token = result.kind === "ok" ? result.session_token : "";
      return [
        result,
        getUser(db),
        loginLogs(db),
        findSessionByTokenHash(db, await sha256Hex(token)),
      ] as const;
    });
    expect(outcome.kind).toBe("ok");
    expect(user?.github_login).toBe("test-owner");
    // The first login keeps the browser's language for the user.
    expect(user?.locale).toBe("ja");
    expect(logs).toEqual([{ action: "login_succeeded", result: "ok" }]);
    expect(session?.device_name).toBe("Test browser");
    // The client secret and the PKCE verifier went to GitHub's token endpoint.
    const tokenRequest: unknown = JSON.parse(seen[0]?.body ?? "{}");
    expect(tokenRequest).toMatchObject({
      client_secret: "test-client-secret",
      code_verifier: "test-verifier",
    });
  });

  it("creates the user only once", async () => {
    fakeGitHub({ login: "Test-Owner" });
    const users = await withDb(async (db) => {
      const d = deps(db);
      await loginInStore(d, INPUT);
      await loginInStore(d, INPUT);
      return db.all(
        z.object({ n: z.number() }),
        "SELECT COUNT(*) AS n FROM users",
      )[0]?.n;
    });
    expect(users).toBe(1);
  });

  it("refuses another account and records the failure, without a session", async () => {
    fakeGitHub({ login: "someone-else" });
    const [outcome, logs, sessions] = await withDb(async (db) => [
      await loginInStore(deps(db), INPUT),
      loginLogs(db),
      db.all(
        z.object({ n: z.number() }),
        "SELECT COUNT(*) AS n FROM sessions",
      )[0]?.n,
    ]);
    expect(outcome).toEqual({ kind: "refused" });
    expect(logs).toEqual([{ action: "login_failed", result: "refused" }]);
    expect(sessions).toBe(0);
  });

  it("refuses a code GitHub does not accept", async () => {
    fakeGitHub({ login: null });
    const outcome = await withDb((db) => loginInStore(deps(db), INPUT));
    expect(outcome).toEqual({ kind: "refused" });
  });

  it("refuses everyone when no account was set at setup", async () => {
    fakeGitHub({ login: "anyone" });
    const outcome = await withDb((db) =>
      loginInStore(deps(db, { allowed_login: "" }), INPUT),
    );
    expect(outcome).toEqual({ kind: "refused" });
  });

  it("returns failed when GitHub cannot be reached, and logs only the kind of error", async () => {
    fakeGitHub({ login: "Test-Owner", down: true });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const outcome = await withDb((db) => loginInStore(deps(db), INPUT));
    expect(outcome).toEqual({ kind: "failed" });
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: "login_failed", error_name: "Error" }),
    );
  });

  it("allows 10 logins a minute from one address, and does not ask GitHub after that", async () => {
    const seen = fakeGitHub({ login: "someone-else" });
    const [eleventh, other] = await withDb(async (db) => {
      const d = deps(db);
      for (let i = 0; i < 10; i++) await loginInStore(d, INPUT);
      return [
        await loginInStore(d, INPUT),
        await loginInStore(d, { ...INPUT, client_ip: "192.0.2.2" }),
      ];
    });
    expect(eleventh).toEqual({ kind: "rate_limited" });
    expect(other).toEqual({ kind: "refused" });
    // Two requests (token and user) per allowed login: 10 + 1 from the other address.
    expect(seen.length).toBe(22);
  });
});

describe("checkSessionInStore", () => {
  async function seed(db: Db, expiresAt: number) {
    const token = "session-token-0123456789";
    insertSession(db, {
      id: newId(SessionId),
      token_hash: await sha256Hex(token),
      device_name: "Test",
      last_used_at: 0,
      expires_at: expiresAt,
    });
    return token;
  }

  it("accepts a current login and moves its expiry", async () => {
    const [ok, session] = await withDb(async (db) => {
      const d = deps(db);
      const token = await seed(db, d.clock.now() + 1);
      return [
        await checkSessionInStore(d, token),
        findSessionByTokenHash(db, await sha256Hex(token)),
      ] as const;
    });
    expect(ok).toBe(true);
    expect(session?.expires_at).toBe(
      new FakeClock().now() + 30 * 24 * 60 * 60 * 1000,
    );
  });

  it("refuses an expired or unknown login", async () => {
    const results = await withDb(async (db) => {
      const d = deps(db);
      const token = await seed(db, d.clock.now());
      return [
        await checkSessionInStore(d, token),
        await checkSessionInStore(d, "unknown"),
      ];
    });
    expect(results).toEqual([false, false]);
  });
});
