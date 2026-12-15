import { env, exports } from "cloudflare:workers";
import { z } from "zod";
import { listSessions } from "../../src/store/sessions";
import { stage } from "../../src/store/registration";
import { beforeAll, expect, it } from "vitest";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { setup, account, api, personal } from "./fixtures";
import { newId, NotificationTargetId } from "../../src/shared/ids";
import { attachBrowser, supportedPush } from "../../src/store/browser-notices";
import {
  insertNotificationTarget,
  listNotificationTargets,
} from "../../src/store/notification-targets";
import {
  challenge,
  prove,
  device,
  remember,
  trusted,
} from "../../src/ops/auth/device";
import { ORIGIN } from "../helpers/app";

beforeAll(async () => {
  await setup();
});
it("forgets only the signed-out browser and refuses unknown push services", async () => {
  const user = await account("User");
  expect(supportedPush("https://fcm.googleapis.com/send")).toBe(true);
  expect(supportedPush("https://example.org")).toBe(false);
  await personal(user.id, (db, kv) => {
    const target = newId(NotificationTargetId);
    insertNotificationTarget(db, {
      kind: "web_push",
      secret: new ArrayBuffer(32),
      label: "Device",
      id: target,
      created_at: 1,
    });
    attachBrowser(db, user.session, target, 1);
    kv.put("trusted:" + user.session, { hash: "fake" });
  });
  expect(
    (await api(user.token, "revoke_session", { session_id: user.session }))
      .status,
  ).toBe(200);
  await personal(user.id, (db, kv) => {
    expect(listNotificationTargets(db)).toHaveLength(0);
    expect(kv.get("trusted:" + user.session)).toBeUndefined();
  });
});

// Use ephemeral P-256 keys and an unsigned "none" attestation. The server
// performs real registration and assertion verification in the Workers runtime.
const encode = isoBase64URL.fromBuffer;
const bytes = (value: string) => new TextEncoder().encode(value);
const digest = async (input: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", input));
function integer(raw: Uint8Array) {
  let i = 0;
  while (i < 31 && !raw[i]) i++;
  const part = raw.slice(i);
  const pad = (part[0] ?? 0) >= 128 ? [0] : [];
  return [2, part.length + pad.length, ...pad, ...part];
}
async function authenticator() {
  const key = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  if (!("publicKey" in key)) throw Error("Expected a key pair");
  const rawKey = await crypto.subtle.exportKey("raw", key.publicKey);
  if (!(rawKey instanceof ArrayBuffer)) throw Error("Expected bytes");
  const pub = new Uint8Array(rawKey);
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array<ArrayBuffer>>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, pub.slice(1, 33)],
      [-3, pub.slice(33)],
    ]),
  );
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const id = encode(raw);
  const rp = await digest(bytes(new URL(ORIGIN).hostname));
  const basic = {
    id,
    rawId: id,
    type: "public-key",
    clientExtensionResults: {},
  };
  const client = (challenge: string, type: string) =>
    bytes(JSON.stringify({ challenge, type, origin: ORIGIN }));
  return {
    register(challenge: string) {
      const authData = new Uint8Array([
        ...rp,
        69,
        0,
        0,
        0,
        0,
        ...new Uint8Array(16),
        0,
        32,
        ...raw,
        ...cose,
      ]);
      const attestationObject = encode(
        isoCBOR.encode(
          new Map<string, string | Uint8Array | Map<string, never>>([
            ["authData", authData],
            ["fmt", "none"],
            ["attStmt", new Map<string, never>()],
          ]),
        ),
      );
      return {
        ...basic,
        response: {
          clientDataJSON: encode(client(challenge, "webauthn.create")),
          attestationObject,
          transports: ["internal", "hybrid"],
        },
      };
    },
    async login(challenge: string, counter = 1) {
      const data = client(challenge, "webauthn.get");
      const auth = new Uint8Array([...rp, 5, 0, 0, 0, counter]);
      const sig = new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          key.privateKey,
          new Uint8Array([...auth, ...(await digest(data))]),
        ),
      );
      const der = [...integer(sig.slice(0, 32)), ...integer(sig.slice(32))];
      return {
        ...basic,
        response: {
          clientDataJSON: encode(data),
          authenticatorData: encode(auth),
          signature: encode(new Uint8Array([48, der.length, ...der])),
        },
      };
    },
  };
}
it("verifies signed assertions, rejects replay and rotates the recovery secret", async () => {
  const a = await account("Person");
  await personal(a.id, async (_db, kv) => {
    const first = await authenticator();
    const options = await challenge(kv, ORIGIN, a.id, true, "Work");
    expect(options).toMatchObject({
      user: { name: "Work", displayName: "Work", id: encode(bytes(a.id)) },
    });
    expect(await challenge(kv, ORIGIN, a.id, true)).toMatchObject({
      user: { name: `1LetterBox · ${a.id.slice(-6)}` },
    });
    const code = await prove(
      kv,
      ORIGIN,
      options.challenge,
      first.register(options.challenge),
      "enable",
    );
    if (!code) throw Error("Expected recovery code");
    const token = await remember(kv, a.session);
    expect(await trusted(kv, [a.session], token)).toBe(true);
    expect(await trusted(kv, [], token)).toBe(false);
    const get = await challenge(kv, ORIGIN, a.id, false);
    expect(get).toMatchObject({
      allowCredentials: [{ transports: ["internal", "hybrid"] }],
    });
    const assertion = await first.login(get.challenge);
    await expect(
      prove(kv, ORIGIN, "wrong", assertion, "login"),
    ).rejects.toThrow();
    await prove(kv, ORIGIN, get.challenge, assertion, "login");
    await expect(
      prove(kv, ORIGIN, get.challenge, assertion, "login"),
    ).rejects.toThrow();
    const second = await authenticator();
    const next = await challenge(kv, ORIGIN, a.id, true);
    const registration = second.register(next.challenge);
    const fresh = await prove(
      kv,
      ORIGIN,
      next.challenge,
      registration,
      "replace",
      code,
    );
    expect(fresh).not.toBe(code);
    await expect(
      prove(kv, ORIGIN, next.challenge, registration, "replace", code),
    ).rejects.toThrow();
    expect(await trusted(kv, [a.session], token)).toBe(false);
    const off = await challenge(kv, ORIGIN, a.id, false);
    await prove(
      kv,
      ORIGIN,
      off.challenge,
      await second.login(off.challenge),
      "disable",
    );
    expect(device(kv)).toBeUndefined();
  });
});

it("binds a new device login to the provider step and clears it after verification", async () => {
  const user = await account("Signed in");
  const client = await authenticator();
  const post = (path: string, cookie: string, body: unknown) =>
    exports.default.fetch(ORIGIN + "/auth/" + path, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie },
      body: JSON.stringify(body),
    });
  async function begin(cookie: string, action: string) {
    const result = await post("options", cookie, { action });
    const { options } = z
      .object({ options: z.object({ challenge: z.string() }) })
      .parse(await result.json());
    return {
      challenge: options.challenge,
      cookie: cookie + "; " + result.headers.get("Set-Cookie")?.split(";")[0],
    };
  }
  const session = "__Host-session=" + user.token;
  const setup = await begin(session, "enable");
  const enabled = await post("verify", setup.cookie, {
    response: client.register(setup.challenge),
  });
  expect(enabled.status).toBe(200);
  const { backup } = z
    .object({ backup: z.string().length(26) })
    .parse(await enabled.json());
  expect((await post("options", "", "login")).status).toBe(400);
  const flow = await stage(env, { id: user.id, back: "/settings" });
  const attempt = await begin("__Host-onboard=" + flow, "login");
  const proof = { response: await client.login(attempt.challenge, 0) };
  const parallel = await begin("__Host-onboard=" + flow, "login");
  const other = await stage(env, { id: user.id, back: "/" });
  const mixed = await begin("__Host-onboard=" + flow, "login");
  expect(
    (
      await post("verify", mixed.cookie.replace(flow, other), {
        response: await client.login(mixed.challenge),
      })
    ).status,
  ).toBe(400);
  const otherProof = { response: await client.login(parallel.challenge, 0) };
  const results = await Promise.all([
    post("verify", attempt.cookie, proof),
    post("verify", parallel.cookie, otherProof),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  const result = results.find((r) => r.status === 200);
  if (!result) throw Error("Expected one sign-in");
  await personal(user.id, (db) => {
    expect(listSessions(db)).toHaveLength(2);
  });
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ url: "/settings" });
  expect(result.headers.getSetCookie().join(" ")).toContain("__Host-session=");
  expect((await post("verify", attempt.cookie, proof)).status).toBe(400);
  const newDevice = await authenticator();
  const retryCookie = "__Host-onboard=" + other;
  const wrong = await begin(retryCookie, "replace");
  const response = newDevice.register(wrong.challenge);
  expect(
    (await post("verify", wrong.cookie, { response, recovery: "wrong" }))
      .status,
  ).toBe(400);
  expect(
    (await post("verify", wrong.cookie, { response, recovery: backup })).status,
  ).toBe(400);
  const retry = await begin(retryCookie, "replace");
  const recovered = await post("verify", retry.cookie, {
    response: newDevice.register(retry.challenge),
    recovery: backup,
  });
  expect(recovered.status).toBe(200);
  const renewed = z
    .object({ url: z.literal("/"), backup: z.string().length(26) })
    .parse(await recovered.json());
  expect(renewed.backup).not.toBe(backup);
  expect((await post("options", retryCookie, { action: "login" })).status).toBe(
    400,
  );
});
