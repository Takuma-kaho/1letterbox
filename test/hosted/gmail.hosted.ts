import { env, exports } from "cloudflare:workers";
import { it, expect, vi, afterEach } from "vitest";
import { z } from "zod";
import { account, api, personal, setup } from "./fixtures";
import { fakeGoogle } from "../helpers/google";
import { ORIGIN } from "../helpers/app";
import { SCREEN_API } from "../../src/shared/screen-api";
import { findMailConnectionByAddress } from "../../src/store/mail-connections";
import { personalKey } from "../../src/store/personal-key";
import { decryptSecret, importSecretKey } from "../../src/shared/crypto";
import { SEND_SECRET_CONTEXT } from "../../src/ops/connections/connect-sending";
import { gmailSender, grantFromCode } from "../../src/external/google";
afterEach(() => {
  vi.restoreAllMocks();
});

it("binds hosted Gmail consent to one session and seals the token for one mailbox", async () => {
  await setup();
  const a = await account("A"),
    b = await account("B"),
    address = "sender@example.net";
  const { address_id } = z
    .object({ data: SCREEN_API.connect_mail.output })
    .parse(await (await api(a.token, "connect_mail", { address })).json()).data;
  const request = (path: string, token: string, cookie = "") =>
    exports.default.fetch(ORIGIN + path, {
      headers: { Cookie: "__Host-session=" + token + "; " + cookie },
      redirect: "manual",
    });
  const start = await request(
    "/auth/google/start?address_id=" + address_id,
    a.token,
  );
  expect(start.status).toBe(302);
  const location = new URL(start.headers.get("Location") ?? "");
  expect(location.searchParams.get("scope")).toBe(
    "openid email https://www.googleapis.com/auth/gmail.send",
  );
  const cookie = start.headers.getSetCookie()[0]?.split(";")[0];
  const callback =
    "/auth/google/callback?code=sample&state=" +
    location.searchParams.get("state");
  const seen = fakeGoogle({ account: address });
  await request(callback, b.token, cookie);
  expect(seen).toHaveLength(0);
  expect(
    (await request(callback, a.token, cookie)).headers.get("Location"),
  ).toContain("send=ok");
  expect(seen).toHaveLength(1);
  await personal(a.id, async (db, kv) => {
    const secret = findMailConnectionByAddress(db, address_id)?.send_secret;
    if (!secret) throw Error("Missing token");
    expect(new TextDecoder().decode(secret)).not.toContain(
      "test-refresh-token",
    );
    const key = await importSecretKey(await personalKey(kv, env, a.id));
    expect(
      await decryptSecret(
        key,
        new Uint8Array(secret),
        SEND_SECRET_CONTEXT + ":" + address_id,
      ),
    ).toBe("test-refresh-token");
    await expect(
      decryptSecret(
        key,
        new Uint8Array(secret),
        SEND_SECRET_CONTEXT + ":other",
      ),
    ).rejects.toThrow();
  });
  await api(a.token, "disconnect_sending", { address_id });
  await personal(a.id, (db) =>
    expect(findMailConnectionByAddress(db, address_id)?.send_secret).toBeNull(),
  );
});

it("does not retry a hosted Gmail handoff after an ambiguous provider error", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ access_token: "test" }))
    .mockResolvedValue(new Response(null, { status: 503 }));
  const sender = gmailSender(
    { client_id: "test", client_secret: "test" },
    { hosted: true },
  );
  expect(
    await sender.send({ refresh_token: "test", raw: "test", large: false }),
  ).toEqual({ kind: "unknown" });
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [, init] of fetcher.mock.calls)
    expect(init?.redirect).toBe("manual");
});
it("refuses a redirected Gmail profile lookup without following it", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({
        access_token: "test",
        refresh_token: "test",
        scope: "https://www.googleapis.com/auth/gmail.send",
      }),
    )
    .mockResolvedValue(Response.redirect("https://other.example/", 307));
  await expect(
    grantFromCode(
      { client_id: "test", client_secret: "test" },
      {
        code: "test",
        code_verifier: "test",
        redirect_uri: ORIGIN + "/auth/google/callback",
      },
    ),
  ).rejects.toThrow("userinfo");
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [, init] of fetcher.mock.calls)
    expect(init?.redirect).toBe("manual");
});
