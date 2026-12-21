import {
  activeName,
  cookieValue,
  SESSION_COOKIE,
  TRUST,
} from "../../src/entry/auth/cookies";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ORIGIN, addSession } from "../helpers/app";
import { fakeGitHub } from "../helpers/github";

afterEach(() => {
  vi.restoreAllMocks();
});

function get(path: string, headers: Record<string, string> = {}) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    headers,
    redirect: "manual",
  });
}

function setCookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

/** Start a login and return the state cookie and the state sent to GitHub. */
async function startLogin(returnPath = "/") {
  const response = await get(
    `/auth/github/login?return=${encodeURIComponent(returnPath)}`,
  );
  const location = new URL(response.headers.get("Location") ?? "");
  const cookie = setCookies(response)[0]?.split(";")[0] ?? "";
  return {
    response,
    location,
    cookie,
    state: location.searchParams.get("state") ?? "",
  };
}

describe("GET /login", () => {
  it("shows one GitHub button in the browser's language, with strict page headers", async () => {
    const response = await get("/login", { "Accept-Language": "ja" });
    const body = await response.text();
    expect(body).toContain(">ログイン</h1>");
    expect(body).toContain("セルフホスト版");
    expect(body).toContain("GitHubでログイン");
    expect(body).not.toContain("/auth/google/");
    expect(body).toContain('href="/auth/github/login?return=%2F"');
    expect(body).toContain('class="auth-bg" aria-hidden="true"');
    expect(body).toContain("linear-gradient(170deg");
    expect(body).toContain("/auth-grain.svg");
    expect(body).not.toContain("login-bg-");
    expect(body).toContain('href="/privacy"');
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "img-src 'self'",
    );
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("shows E01 or E02 when asked, and nothing else", async () => {
    expect(
      await (await get("/login?error=E01", { "Accept-Language": "en" })).text(),
    ).toContain("This account cannot be used.");
    expect(await (await get("/login?error=<script>")).text()).not.toContain(
      "<script>",
    );
  });
});

describe("GET /logged-out", () => {
  it("says this device is signed out, without logging in, and offers to sign in again", async () => {
    const response = await get("/logged-out", { "Accept-Language": "ja" });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("ログアウトしました");
    expect(body).toContain("ほかの端末は、ログインしたままです。");
    expect(body).toContain('href="/auth/github/login?return=%2F"');
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
  });
});

describe("GET /privacy", () => {
  it("shows the privacy policy without logging in, in the browser's language, with strict page headers", async () => {
    const ja = await get("/privacy", { "Accept-Language": "ja" });
    expect(ja.status).toBe(200);
    const body = await ja.text();
    expect(body).toContain("プライバシーポリシー");
    expect(body).toContain("Gmail APIで受信トレイは読みません。");
    expect(body).toContain("送信許可を解除");
    expect(body).toContain("Limited Use");
    expect(body).toContain("初期設定で90日");
    expect(body).toContain("最長30日のCookie");
    expect(ja.headers.has("Set-Cookie")).toBe(false);
    expect(ja.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(ja.headers.get("Content-Security-Policy")).not.toContain("script");
    const en = await (
      await get("/privacy", { "Accept-Language": "en" })
    ).text();
    expect(en).toContain("Privacy policy");
    expect(en).toContain("Settings → Integrations");
    expect(en).toContain("advertising cookies");
    expect(en).toContain(
      "https://developers.google.com/terms/api-services-user-data-policy",
    );
  });
});

describe("GET /auth/github/login", () => {
  it("sends the browser to GitHub with a state and a PKCE challenge, and keeps them in a cookie", async () => {
    const { response, location, cookie, state } = await startLogin(
      "/oauth/authorize?x=1",
    );
    expect(response.status).toBe(302);
    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(location.searchParams.get("client_id")).toBe("test-client-id");
    expect(location.searchParams.get("redirect_uri")).toBe(
      `${ORIGIN}/auth/github/callback`,
    );
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(state).toMatch(/^[a-z0-9]{32}$/);
    expect(cookie.startsWith(`__Host-login=${state}.`)).toBe(true);
    expect(setCookies(response)[0]).toContain("HttpOnly");
  });
});

describe("GET /auth/github/callback", () => {
  it("logs in, sets the login cookie, and goes back to where the login started", async () => {
    fakeGitHub({ login: "test-owner" });
    const { cookie, state } = await startLogin("/oauth/authorize?x=1");
    const response = await get(`/auth/github/callback?code=c&state=${state}`, {
      Cookie: cookie,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/oauth/authorize?x=1");
    const session = setCookies(response).find((c) =>
      c.startsWith("__Host-session="),
    );
    expect(session).toMatch(
      /^__Host-session=[a-z0-9]{43}; Max-Age=2592000; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    );
  });

  it("goes back to a return path with dots in it", async () => {
    fakeGitHub({ login: "test-owner" });
    const { cookie, state } = await startLogin("/a.b/c.d?e=f.g");
    const response = await get(`/auth/github/callback?code=c&state=${state}`, {
      Cookie: cookie,
    });
    expect(response.headers.get("Location")).toBe("/a.b/c.d?e=f.g");
  });

  it("does not log in when the state does not match the browser's cookie", async () => {
    const seen = fakeGitHub({ login: "test-owner" });
    const { cookie } = await startLogin();
    const response = await get("/auth/github/callback?code=c&state=other", {
      Cookie: cookie,
    });
    expect(response.headers.get("Location")).toBe("/login");
    expect(seen).toEqual([]);
  });

  it("does not log in without the cookie from the start of the login", async () => {
    const response = await get("/auth/github/callback?code=c&state=x");
    expect(response.headers.get("Location")).toBe("/login");
  });

  it("shows E01 for another account and E02 when GitHub is down", async () => {
    fakeGitHub({ login: "someone-else" });
    const first = await startLogin();
    const refused = await get(
      `/auth/github/callback?code=c&state=${first.state}`,
      { Cookie: first.cookie },
    );
    expect(refused.headers.get("Location")).toBe("/login?error=E01");

    vi.restoreAllMocks();
    fakeGitHub({ login: "test-owner", down: true });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const second = await startLogin();
    const failed = await get(
      `/auth/github/callback?code=c&state=${second.state}`,
      { Cookie: second.cookie },
    );
    expect(failed.headers.get("Location")).toBe("/login?error=E02");
  });
});

describe("GET /", () => {
  it("sends a browser without a login to /login", async () => {
    expect((await get("/")).headers.get("Location")).toBe("/login");
  });

  it("shows the page after login to a logged-in browser", async () => {
    const token = await addSession();
    const response = await get("/", { Cookie: `__Host-session=${token}` });
    expect(response.status).toBe(200);
  });
});

it("reads the active login and its matching device cookie only for a valid selector", () => {
  const slot = "abc12345".repeat(4);
  const req = (selector: string) =>
    new Request(ORIGIN, {
      headers: {
        Cookie: [
          "__Host-active=" + selector,
          "__Host-session=legacy",
          "__Host-box-" + slot + "=selected",
          "__Host-device-" + slot + "=device",
        ].join("; "),
      },
    });
  expect(activeName(req(slot))).toBe("__Host-box-" + slot);
  expect(cookieValue(req(slot), SESSION_COOKIE)).toBe("selected");
  expect(cookieValue(req(slot), TRUST)).toBe("device");
  expect(cookieValue(req("wrong"), SESSION_COOKIE)).toBe("legacy");
  expect(cookieValue(req("0".repeat(32)), SESSION_COOKIE)).toBeNull();
});
