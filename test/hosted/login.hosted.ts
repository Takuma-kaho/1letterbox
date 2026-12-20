import { systemClock } from "../../src/shared/clock";
import { tenantOf } from "../../src/store/data-store";
import {
  attachBrowser,
  browserActive,
  browserDelivery,
  updateBrowserDelivery,
} from "../../src/store/browser-notices";
import { listSessions } from "../../src/store/sessions";
import {
  insertNotificationTarget,
  listNotificationTargets,
} from "../../src/store/notification-targets";
import { newId, NotificationTargetId } from "../../src/shared/ids";
import { it, expect, beforeAll, vi, afterEach } from "vitest";
import { env, exports } from "cloudflare:workers";
import { setup, personal, api } from "./fixtures";
import {
  stage,
  findIdentity,
  identityKey,
  reserveIdentity,
} from "../../src/store/registration";
import { hostedEntry } from "../../src/entry/auth/hosted-entry";
import { ORIGIN } from "../helpers/app";
import { getUser } from "../../src/store/users";
import { sessionRoute } from "../../src/ops/auth/route";

const app = Object.assign(
  { ...env },
  {
    HOSTED_APP_ORIGIN: ORIGIN,
    GOOGLE_CLIENT_ID: "example",
    GOOGLE_CLIENT_SECRET: "test",
    GITHUB_CLIENT_ID: "example",
    GITHUB_CLIENT_SECRET: "test",
  },
);
beforeAll(async () => {
  await setup();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
function call(
  path: string,
  cookie = "",
  body?: unknown,
  origin = ORIGIN,
  slot?: string,
) {
  return hostedEntry(
    new Request(ORIGIN + path, {
      headers: {
        Cookie: cookie,
        Origin: origin,
        ...(slot && { "X-1LB-Slot": slot }),
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    }),
    app,
    () => {},
  );
}
function cookie(response: Response, name = "onboard") {
  return (
    response.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-" + name + "="))
      ?.split(";")[0] ?? ""
  );
}
async function oauth(mode: string, provider = "google") {
  const start = await call(
    "/auth/start/" + provider + "?mode=" + mode + "&return=//evil.example",
  );
  const url = new URL(start.headers.get("location") ?? "");
  expect(url.searchParams.get("scope")).not.toContain("gmail");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  const path =
    "/auth/return/" +
    provider +
    "?code=c&state=" +
    url.searchParams.get("state");
  const result = await call(path, cookie(start));
  expect((await call(path, cookie(start))).headers.get("location")).toContain(
    "failed",
  );
  return result;
}
it("requires consent, verifies provider ownership and issues an isolated session", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Response.json(
        url.includes("token")
          ? { access_token: "provider" }
          : { sub: "123", email: "me@example.org", email_verified: true },
      ),
    ),
  );
  expect((await oauth("login")).headers.get("location")).toContain("missing");
  const step = cookie(await oauth("signup"));
  expect(await (await call("/auth/pending", step)).json()).toMatchObject({
    verified: true,
    email: "me@example.org",
  });
  const body = { plan: "free", accepted: true };
  expect(
    (await call("/auth/enroll", step, body, "https://elsewhere.test")).status,
  ).toBe(403);
  expect(
    (await call("/auth/enroll", step, { ...body, accepted: false })).status,
  ).toBe(400);
  expect(
    (await call("/auth/enroll", step, { ...body, plan: "month" })).status,
  ).toBe(400);
  const res = await call("/auth/enroll", step, body);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ url: "/", backup: null });
  expect((await call("/auth/enroll", step, body)).status).toBe(400);
  const token = cookie(res, "session").slice(15);
  expect(await sessionRoute(env, token)).toBeTruthy();
  for (const [back, expected] of [
    ["/oauth/authorize?state=client", "/oauth/authorize?state=client"],
    ["//evil.example", "/"],
  ] as const) {
    const resume = await call(
      "/auth/start/google?return=" + encodeURIComponent(back),
      cookie(res, "session"),
    );
    expect(resume.headers.get("location")).toBe(expected);
  }
  const sessions = await api(token);
  expect(sessions.status).toBe(200);
  expect(sessions.headers.get("Set-Cookie")).toContain("Max-Age=2592000");
  const key = await identityKey(env, {
    provider: "google",
    subject: "123",
    email: null,
  });
  const record = await findIdentity(env, key);
  if (!record) throw Error("Missing registration");
  await personal(record.user_id, (db, kv) => {
    expect(getUser(db)?.retention_days).toBe(30);
    expect(kv.get("contact")).toBeInstanceOf(Uint8Array);
  });
  expect((await oauth("login")).headers.get("location")).toBe("/");
});
it("refuses unverified GitHub email and a forged verification code", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Response.json(
        url.includes("token")
          ? { access_token: "provider" }
          : url.includes("emails")
            ? [{ email: "me@example.org", verified: false, primary: true }]
            : { id: 33 },
      ),
    ),
  );
  const step = cookie(await oauth("signup", "github"));
  expect(await (await call("/auth/pending", step)).json()).toMatchObject({
    verified: false,
    email: null,
  });
  expect(
    (
      await call("/auth/enroll", step, {
        accepted: true,
        plan: "free",
        email: "me@example.org",
      })
    ).status,
  ).toBe(400);
  const pending = await stage(env, {
    key: "test",
    email: "me@example.org",
    code: "invalid",
    provider: "github",
    back: "/",
  });
  expect(
    (
      await call("/auth/enroll", "__Host-onboard=" + pending, {
        accepted: true,
        plan: "free",
        code: "bogus",
      })
    ).status,
  ).toBe(400);
});

it("requires the delivered code when replacing a provider's verified address", async () => {
  let code = "";
  let deliveries = 0;
  const delivery: Env = {
    ...app,
    HOSTED_CONTACT_FROM: "contact@example.org",
    EMAIL: {
      send(message) {
        if (++deliveries === 1)
          return Promise.reject(Error("Delivery unavailable"));
        if ("text" in message && typeof message.text === "string")
          code = message.text.slice(0, 8);
        return Promise.resolve({ messageId: "test" });
      },
    },
  };
  const flow = await stage(env, {
    provider: "google",
    key: "other",
    email: "original@example.org",
    back: "/",
  });
  const send = () =>
    hostedEntry(
      new Request(ORIGIN + "/auth/contact", {
        method: "POST",
        headers: { Origin: ORIGIN, Cookie: "__Host-onboard=" + flow },
        body: JSON.stringify({ email: "new@example.org" }),
      }),
      delivery,
      () => {},
    );
  expect((await send()).status).toBe(400);
  const results = await Promise.all([send(), send()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  expect(deliveries).toBe(2);
  const res = results.find((r) => r.ok);
  if (!res) throw Error("No delivery");
  const next = cookie(res);
  expect(code).toHaveLength(8);
  expect(
    (
      await call("/auth/enroll", next, {
        plan: "free",
        accepted: true,
        code: "bad",
      })
    ).status,
  ).toBe(400);
  const joined = await call("/auth/enroll", next, {
    plan: "free",
    accepted: true,
    code,
  });
  const account = await call("/api/account", cookie(joined, "session"));
  expect(await account.json()).toMatchObject({ email: "new@example.org" });
  expect((await call("/auth/pending", next)).status).toBe(400);
});

it("applies the retried plan only before provisioning completes", async () => {
  const key = "interrupted";
  const paid = { ...app, HOSTED_TEST_PLANS: "enabled" };
  const pending = await reserveIdentity(paid, key, "year");
  async function join(plan: string) {
    const step = await stage(env, {
      provider: "google",
      key,
      email: "retry@example.org",
      back: "/",
    });
    return hostedEntry(
      new Request(ORIGIN + "/auth/enroll", {
        method: "POST",
        headers: { Origin: ORIGIN, Cookie: "__Host-onboard=" + step },
        body: JSON.stringify({ plan, accepted: true }),
      }),
      paid,
      () => {},
    );
  }
  const res = await join("free");
  expect(res.status).toBe(200);
  const account = await call("/api/account", cookie(res, "session"));
  expect(await account.json()).toMatchObject({ plan: "free" });
  const first = await findIdentity(env, key);
  expect(first).toMatchObject({ user_id: pending.user_id, plan: "free" });
  await personal(pending.user_id, (db) => {
    expect(getUser(db)?.retention_days).toBe(30);
  });
  expect((await join("month")).status).toBe(200);
  expect(await findIdentity(env, key)).toEqual(first);
  expect((await call("/api/account", cookie(res, "session"))).status).toBe(200);
});

it("keeps hosted entry on its configured origin and preserves MCP consent paths", async () => {
  expect(
    (await exports.default.fetch("https://unrelated.example/login")).status,
  ).toBe(403);
  const home = await exports.default.fetch(ORIGIN + "/", {
    redirect: "manual",
  });
  expect(home.headers.get("location")).toBe("/login?return=%2F");
  const consent = await exports.default.fetch(
    ORIGIN + "/oauth/authorize?state=client",
    { redirect: "manual" },
  );
  expect(consent.headers.get("location")).toBe(
    "/login?return=%2Foauth%2Fauthorize%3Fstate%3Dclient",
  );
  const start = await exports.default.fetch(
    ORIGIN + "/auth/start/google?mode=signup",
    { redirect: "manual" },
  );
  expect(start.status).toBe(303);
  const login = new URL(start.headers.get("location") ?? "");
  expect(login.searchParams.get("redirect_uri")).toBe(
    ORIGIN + "/auth/return/google",
  );
  expect((await exports.default.fetch(ORIGIN + "/api/account")).status).toBe(
    401,
  );
  expect(
    (
      await exports.default.fetch(ORIGIN + "/api/account", {
        method: "POST",
        body: "{}",
      })
    ).status,
  ).toBe(403);
});

it("requires the original identity and one-use confirmation before withdrawal", async () => {
  let subject = "withdrawal-01";
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Response.json(
        url.includes("token")
          ? { access_token: "example" }
          : { sub: subject, email: "test@example.org", email_verified: true },
      ),
    ),
  );
  const signup = cookie(await oauth("signup"));
  const session = cookie(
    await call("/auth/enroll", signup, { plan: "free", accepted: true }),
    "session",
  );
  const recheck = async () => {
    const response = await call("/auth/withdraw/start", session, "google");
    const body = await response.json<{ url: string }>();
    const state = new URL(body.url).searchParams.get("state");
    return call(
      "/auth/return/google?code=test&state=" + state,
      session + "; " + cookie(response),
    );
  };
  subject = "another-user";
  expect((await recheck()).headers.get("Location")).toContain("failed");
  subject = "withdrawal-01";
  const proof = await recheck();
  expect(proof.headers.get("Location")).toBe(
    "/settings?tab=account&withdraw=confirm",
  );
  const both = session + "; " + cookie(proof);
  expect(
    (await call("/auth/withdraw", session, { confirmed: true })).status,
  ).toBe(400);
  expect(
    (await call("/auth/withdraw", both, { confirmed: false })).status,
  ).toBe(400);
  expect(
    (
      await call(
        "/auth/withdraw",
        both,
        { confirmed: true },
        "https://elsewhere.test",
      )
    ).status,
  ).toBe(403);
  expect((await call("/api/account", session)).status).toBe(200);
  const accepted = await call("/auth/withdraw", both, { confirmed: true });
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toEqual({ url: "/login" });
  expect((await call("/auth/withdraw", both, { confirmed: true })).status).toBe(
    400,
  );
  expect((await call("/api/account", session)).status).toBe(401);
});

it.each(["google", "github"])(
  "rejects %s token redirects without forwarding credentials",
  async (provider) => {
    const send = vi.fn((url: string, init: RequestInit) => {
      const request = new Request(url, init);
      expect(request.redirect).toBe("manual");
      return Response.redirect("https://different.example/", 307);
    });
    vi.stubGlobal("fetch", send);
    const result = await oauth("signup", provider);
    expect(result.headers.get("location")).toContain("failed");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[1].redirect).toBe("manual");
  },
);

let testAddress = 77;
async function twoLogins() {
  const ip = "192.0.2." + testAddress++;
  const jar = new Map<string, string>();
  const cookies = () => Array.from(jar, ([k, v]) => k + "=" + v).join("; ");
  function apply(res: Response) {
    for (const header of res.headers.getSetCookie()) {
      expect(header).toContain("Secure; HttpOnly; SameSite=Lax");
      const [k, v] = header.split(";")[0]!.split("=");
      if (v) jar.set(k!, v);
      else jar.delete(k!);
    }
  }
  async function add(name: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Response.json(
          url.includes("token")
            ? { access_token: "provider" }
            : { sub: name, email: name + "@example.org", email_verified: true },
        ),
      ),
    );
    const start = await hostedEntry(
      new Request(ORIGIN + "/auth/start/google?mode=signup&add=1", {
        headers: { Cookie: cookies(), "CF-Connecting-IP": ip },
      }),
      app,
      () => {},
    );
    const state = new URL(start.headers.get("location")!).searchParams.get(
      "state",
    );
    apply(start);
    const auth = await call(
      "/auth/return/google?code=c&state=" + state,
      cookies(),
    );
    apply(auth);
    if (auth.headers.get("location") === "/join") {
      const joined = await call("/auth/enroll", cookies(), {
        plan: "free",
        accepted: true,
      });
      expect(joined.status).toBe(200);
      apply(joined);
    } else expect(auth.headers.get("location")).toBe("/");
  }
  const path = "/auth/accounts";
  await add("firstbox");
  const first = jar.get("__Host-session")!;
  const scoped = await sessionRoute(env, first);
  if (!scoped) throw Error("Missing initial session");
  const tenant = tenantOf(scoped);
  if (tenant.edition !== "hosted") throw Error("Missing owner");
  const target = newId(NotificationTargetId);
  const id = await personal(tenant.user_id, (db) => {
    const session = listSessions(db)[0]!;
    insertNotificationTarget(db, {
      id: target,
      kind: "web_push",
      label: "Safari",
      secret: new ArrayBuffer(32),
      created_at: 1,
    });
    attachBrowser(db, session.id, target, 1);
    return session.id;
  });
  const delivery = () =>
    personal(tenant.user_id, (db) =>
      browserActive(db, target, systemClock.now()),
    );
  expect(await delivery()).toBe(true);
  await add("secondbox");
  expect(await delivery()).toBe(false);
  expect(
    (await call(path, cookies(), "list", "https://other.example")).status,
  ).toBe(403);
  const list = async () =>
    (await call(path, cookies(), "list")).json<{
      accounts: { email: string; current: boolean; slot: string }[];
    }>();
  const data = await list();
  expect(data.accounts.map((a) => [a.email, a.current])).toEqual([
    ["secondbox@example.org", true],
    ["firstbox@example.org", false],
  ]);
  expect(JSON.stringify(data)).not.toContain(first);
  expect((await call(path, cookies(), tenant.user_id)).status).toBe(404);
  const [secondSlot, firstSlot] = data.accounts.map((a) => a.slot);
  const confirm = (slot = jar.get("__Host-active")) =>
    call(path, cookies(), "confirm", ORIGIN, slot);
  expect((await confirm()).status).toBe(200);
  const secondToken = jar.get("__Host-box-" + secondSlot)!;
  const second = await sessionRoute(env, secondToken);
  if (!second) throw Error("Missing second session");
  const owner = tenantOf(second);
  if (owner.edition !== "hosted") throw Error("Missing second owner");
  const secondPaused = () =>
    personal(
      owner.user_id,
      (db) => browserDelivery(db, listSessions(db)[0]!.id).paused,
    );
  return {
    jar,
    cookies,
    apply,
    add,
    path,
    first,
    firstSlot,
    secondSlot,
    confirm,
    list,
    tenant,
    id,
    delivery,
    secondPaused,
  };
}

it("SEC15 switches only between valid browser logins and restores just their own push targets", async () => {
  const {
    jar,
    cookies,
    apply,
    add,
    path,
    first,
    firstSlot,
    secondSlot,
    confirm,
    list,
    tenant,
    id,
    delivery,
  } = await twoLogins();
  const change = await call(path, cookies(), firstSlot);
  expect(change.status).toBe(200);
  expect(await delivery()).toBe(false);
  apply(change);
  expect((await confirm(secondSlot)).status).toBe(409);
  expect((await confirm()).status).toBe(200);
  expect(await delivery()).toBe(true);
  expect((await list()).accounts[0]?.email).toBe("firstbox@example.org");
  const stale = await hostedEntry(
    new Request(ORIGIN + "/api/ops/list_sessions", {
      method: "POST",
      headers: { Cookie: cookies(), Origin: ORIGIN, "X-1LB-Slot": secondSlot! },
      body: "{}",
    }),
    app,
    () => {},
  );
  expect(stale.status).toBe(409);
  await add("firstbox");
  expect((await list()).accounts).toHaveLength(2);
  expect(await delivery()).toBe(true);
  apply(await call(path, cookies(), secondSlot));
  expect(await delivery()).toBe(false);
  expect((await api(first, "revoke_session", { session_id: id })).status).toBe(
    200,
  );
  expect((await list()).accounts).toHaveLength(1);
  expect((await call(path, cookies(), firstSlot)).status).toBe(404);
  expect(
    await personal(tenant.user_id, (db) => listNotificationTargets(db)),
  ).toEqual([]);
  const last = await call("/api/ops/list_sessions", cookies(), {});
  const {
    data: { sessions },
  } = await last.json<{
    data: { sessions: { session_id: string; current: boolean }[] };
  }>();
  const active = sessions.find((row) => row.current)!;
  expect(
    (
      await call("/api/ops/revoke_session", cookies(), {
        session_id: active.session_id,
      })
    ).status,
  ).toBe(200);
  const out = await call("/logged-out", cookies());
  expect(out.headers.get("location")).toBe("/login");
  apply(out);
  expect(jar.has("__Host-active")).toBe(false);
  expect(jar.has("__Host-box-" + secondSlot)).toBe(false);
  expect((await call(path, cookies(), "list")).status).toBe(401);
});

it("SEC15 recovers a lost switch response without activating an unselected login", async () => {
  const { cookies, apply, path, firstSlot, confirm, delivery, secondPaused } =
    await twoLogins();
  expect((await call(path, cookies(), "confirm")).status).toBe(403);
  expect((await call(path, cookies(), firstSlot)).status).toBe(200);
  expect(await delivery()).toBe(false);
  expect(await secondPaused()).toBe(1);
  expect((await confirm()).status).toBe(200);
  expect(await delivery()).toBe(false);
  expect(await secondPaused()).toBe(0);
  expect((await call(path, cookies(), firstSlot)).status).toBe(200);
  const retry = await call(path, cookies(), firstSlot);
  expect(retry.status).toBe(200);
  apply(retry);
  expect((await confirm()).status).toBe(200);
  expect(await delivery()).toBe(true);
  expect(await secondPaused()).toBe(1);
});

it("SEC15 repairs old delivery state and fences delayed tabs", async () => {
  const {
    cookies,
    apply,
    path,
    firstSlot,
    secondSlot,
    confirm,
    delivery,
    secondPaused,
    tenant,
    id,
  } = await twoLogins();
  const stale = await personal(tenant.user_id, (db) => {
    const { revision } = browserDelivery(db, id);
    updateBrowserDelivery(db, id, true, revision);
    return revision + 1;
  });
  expect(await delivery()).toBe(true);
  expect((await confirm()).status).toBe(200);
  expect(await delivery()).toBe(false);
  expect(
    await personal(tenant.user_id, (db) =>
      updateBrowserDelivery(db, id, true, stale),
    ),
  ).toBe(false);
  const switches = await Promise.all(
    [1, 2].map(() => call(path, cookies(), firstSlot, ORIGIN, secondSlot)),
  );
  const completed = switches.find((res) => res.ok);
  expect(await delivery()).toBe(false);
  if (completed) apply(completed);
  else apply(await call(path, cookies(), firstSlot));
  expect((await confirm(secondSlot)).status).toBe(409);
  expect((await confirm()).status).toBe(200);
  expect(await delivery()).toBe(true);
  expect(await secondPaused()).toBe(1);
});

it.each(["valid", "expired", "unavailable"])(
  "withdrawal returns to the correct destination with a %s saved login",
  async (state) => {
    const { apply, cookies, jar, tenant, firstSlot, id, confirm, delivery } =
      await twoLogins();
    const start = await call("/auth/withdraw/start", cookies(), "google");
    apply(start);
    const { url } = await start.json<{ url: string }>();
    apply(
      await call(
        "/auth/return/google?code=c&state=" +
          new URL(url).searchParams.get("state"),
        cookies(),
      ),
    );
    if (state === "expired")
      await personal(tenant.user_id, (db) =>
        db.run("UPDATE sessions SET expires_at=1 WHERE id=?", id),
      );
    if (state === "unavailable") {
      for (let i = 0; i < 8; i++)
        jar.set("__Host-box-" + String(i).padStart(32, "0"), "invalid");
    }
    const result = await call("/auth/withdraw", cookies(), { confirmed: true });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      url: state === "valid" ? "/" : "/login",
    });
    apply(result);
    if (state === "valid") {
      expect(jar.get("__Host-active")).toBe(firstSlot);
      expect((await confirm()).status).toBe(200);
      expect(await delivery()).toBe(true);
    } else expect(jar.has("__Host-active")).toBe(false);
  },
);

it("logout returns to the other saved login", async () => {
  const { apply, cookies, confirm, delivery } = await twoLogins();
  const current = await (
    await call("/api/ops/list_sessions", cookies(), {})
  ).json<{ data: { sessions: { session_id: string }[] } }>();
  await call("/api/ops/revoke_session", cookies(), {
    session_id: current.data.sessions[0]!.session_id,
  });
  const out = await call("/logged-out", cookies());
  expect(out.headers.get("Location")).toBe("/");
  apply(out);
  expect((await confirm()).status).toBe(200);
  expect(await delivery()).toBe(true);
});
