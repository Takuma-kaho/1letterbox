import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { hostedEntry } from "../../src/entry/auth/hosted-entry";
import { account, setup } from "./fixtures";
import { hostedRedirect } from "../../site/worker";
import { LANG_DIRS, languageRedirect } from "../../site/lang";

beforeAll(async () => {
  await setup();
});

const origin = "https://app.example";
function fixture() {
  const calls: Request[] = [];
  const site: Pick<Fetcher, "fetch"> = {
    async fetch(input) {
      const request = new Request(input);
      calls.push(request);
      return (
        hostedRedirect(new URL(request.url), origin) ??
        (await languageRedirect(request, {
          fetch: () => Promise.resolve(Response.json({ en: ["/"] })),
          connect: () => {
            throw Error("Unexpected connection");
          },
        })) ??
        new Response(request.method === "HEAD" ? null : "public", {
          headers: {
            "Set-Cookie": "__Host-session=bad",
            "Cache-Control": "public",
          },
        })
      );
    },
  };
  const config = { ...env, HOSTED_SITE_ORIGIN: origin, HOSTED_SITE: site };
  function visit(path: string, init?: RequestInit) {
    return hostedEntry(new Request(origin + path, init), config, () => {});
  }
  return { calls, visit };
}

it("selects the app only after validating the session and never caches either home", async () => {
  const { calls, visit } = fixture();
  for (const cookie of ["", "__Host-session=expired"]) {
    const page = await visit("/?code=private", {
      headers: {
        Cookie: cookie + "; lang=zh-Hant; __Host-device=private",
        Authorization: "Bearer private",
        "Accept-Language": "zh",
      },
    });
    expect(await page.text()).toBe("public");
    expect(page.headers.get("Cache-Control")).toContain("no-store");
    expect(page.headers.get("Vary")).toContain("Cookie");
    expect(page.headers.has("Set-Cookie")).toBe(false);
    expect(page.headers.get("Content-Security-Policy")).toContain(
      "script-src 'self';",
    );
    const forwarded = calls.at(-1)!;
    expect(forwarded.url).toBe(origin + "/");
    expect(forwarded.headers.get("Cookie")).toBe("lang=zh-Hant");
    expect(forwarded.headers.get("Accept-Language")).toBe("zh");
    expect(forwarded.headers.has("Authorization")).toBe(false);
  }
  const localized = await visit("/", { headers: { "Accept-Language": "en" } });
  expect(localized.headers.get("Location")).toBe("/en/");
  expect(localized.headers.get("Cache-Control")).toContain("no-store");
  const { token } = await account("home");
  const app = await visit("/", {
    headers: { Cookie: "__Host-session=" + token },
  });
  expect(await app.text()).toContain('name="edition" content="hosted"');
  expect(app.headers.get("Cache-Control")).toBe("no-store");
  expect(calls).toHaveLength(3);
  expect((await visit("/", { method: "HEAD" })).status).toBe(200);
  expect((await visit("/", { method: "POST" })).status).toBe(401);
});

it("keeps canonical login and protected paths in the app across all site languages", async () => {
  const { calls, visit } = fixture();
  for (const path of ["/login", "/signup"]) {
    for (const dir of ["", ...LANG_DIRS.map((d) => "/" + d)]) {
      const page = await visit(dir + path + "/");
      expect(page.headers.get("Location")).toBe(origin + path);
    }
    expect(await (await visit(path)).text()).toContain('name="edition"');
  }
  calls.length = 0;
  expect((await visit("/settings")).headers.get("Location")).toBe(
    "/login?return=%2Fsettings",
  );
  expect((await visit("/api/account")).status).toBe(401);
  expect((await visit("/api/checkout")).status).toBe(401);
  expect((await visit("/api/contact", { method: "POST" })).status).toBe(403);
  expect(calls).toHaveLength(0);
  for (const path of ["/help/", "/en/terms/", "/privacy/", "/assets/lp.css"])
    expect(await (await visit(path)).text()).toBe("public");
  const response = await visit("/api/contact", {
    method: "POST",
    headers: {
      Origin: origin,
      "CF-Connecting-IP": "192.0.2.1",
      Cookie: "__Host-session=private",
    },
    body: "example",
  });
  expect(response.status).toBe(200);
  const contact = calls.at(-1)!;
  expect(contact.headers.get("CF-Connecting-IP")).toBe("192.0.2.1");
  expect(contact.headers.has("Cookie")).toBe(false);
  expect(await contact.text()).toBe("example");
});
