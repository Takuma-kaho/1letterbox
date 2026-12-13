// Browser notices: encryption for the browser and the VAPID signature.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  encryptPush,
  fromBase64Url,
  isPushEndpoint,
  sendPush,
  toBase64Url,
  vapidAuthorization,
  type VapidKeys,
} from "./web-push";

/** An EC P-256 key pair from base64url raw keys, as RFC 8291's example gives them. */
async function keyPairOf(
  publicKey: string,
  privateKey: string,
  algorithm: "ECDH" | "ECDSA",
): Promise<CryptoKeyPair> {
  const raw = fromBase64Url(publicKey);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: toBase64Url(raw.slice(1, 33)),
    y: toBase64Url(raw.slice(33, 65)),
  };
  const usages: ("deriveBits" | "sign")[] =
    algorithm === "ECDH" ? ["deriveBits"] : ["sign"];
  return {
    publicKey: await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: algorithm, namedCurve: "P-256" },
      true,
      algorithm === "ECDH" ? [] : ["verify"],
    ),
    privateKey: await crypto.subtle.importKey(
      "jwk",
      { ...jwk, d: privateKey },
      { name: algorithm, namedCurve: "P-256" },
      true,
      usages,
    ),
  };
}

// RFC 8291, section 5.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

async function newVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  if (!("privateKey" in pair)) throw new Error("Not a key pair.");
  const raw = z
    .instanceof(ArrayBuffer)
    .parse(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = z
    .object({ d: z.string() })
    .parse(await crypto.subtle.exportKey("jwk", pair.privateKey));
  return { public_key: toBase64Url(new Uint8Array(raw)), private_key: jwk.d };
}

const Claims = z.object({ aud: z.string(), exp: z.number(), sub: z.string() });

describe("encryptPush", () => {
  it("matches the example in RFC 8291", async () => {
    const body = await encryptPush(
      {
        endpoint:
          "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV",
        keys: { p256dh: RFC.uaPublic, auth: RFC.auth },
      },
      new TextEncoder().encode(RFC.plaintext),
      {
        salt: fromBase64Url(RFC.salt),
        keyPair: await keyPairOf(RFC.asPublic, RFC.asPrivate, "ECDH"),
      },
    );
    expect(toBase64Url(body)).toBe(RFC.body);
  });

  it("uses a new key and salt each time", async () => {
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: RFC.uaPublic, auth: RFC.auth },
    };
    const text = new TextEncoder().encode("same");
    const a = await encryptPush(subscription, text);
    const b = await encryptPush(subscription, text);
    expect(toBase64Url(a)).not.toBe(toBase64Url(b));
  });
});

describe("vapidAuthorization", () => {
  it("signs a JWT for the push service's origin that the public key verifies", async () => {
    const keys = await newVapidKeys();
    const header = await vapidAuthorization(
      keys,
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://app.example",
      1_800_000_000_000,
    );
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    if (match === null) throw new Error(`Unexpected header: ${header}`);
    const [, head = "", body = "", sig = "", k = ""] = match;
    expect(k).toBe(keys.public_key);
    const claims = Claims.parse(
      JSON.parse(new TextDecoder().decode(fromBase64Url(body))),
    );
    expect(claims).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1_800_000_000 + 12 * 60 * 60,
      sub: "https://app.example",
    });
    const publicKey = await crypto.subtle.importKey(
      "raw",
      fromBase64Url(keys.public_key),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      fromBase64Url(sig),
      new TextEncoder().encode(`${head}.${body}`),
    );
    expect(valid).toBe(true);
  });
});

describe("sendPush", () => {
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    keys: { p256dh: RFC.uaPublic, auth: RFC.auth },
  };

  it("posts the encrypted notice with the VAPID header", async () => {
    const keys = await newVapidKeys();
    const requests: Request[] = [];
    const outcome = await sendPush(
      (input, init) => {
        requests.push(new Request(input, init));
        return Promise.resolve(new Response(null, { status: 201 }));
      },
      keys,
      subscription,
      { title: "t" },
      "https://app.example",
      1_000,
    );
    expect(outcome).toBe("sent");
    const [request] = requests;
    expect(request?.headers.get("Content-Encoding")).toBe("aes128gcm");
    expect(request?.headers.get("Authorization")).toMatch(/^vapid t=/);
    // The notice is not readable on the way.
    expect(await request?.text()).not.toContain('"title"');
  });

  it("says the browser is gone on 404 and 410, and failed otherwise", async () => {
    const keys = await newVapidKeys();
    const send = (status: number) =>
      sendPush(
        () => Promise.resolve(new Response(null, { status })),
        keys,
        subscription,
        {},
        "https://app.example",
        1_000,
      );
    expect(await send(410)).toBe("gone");
    expect(await send(404)).toBe("gone");
    expect(await send(500)).toBe("failed");
  });

  it("does not call a host that is not a push service", async () => {
    const keys = await newVapidKeys();
    let called = false;
    const outcome = await sendPush(
      () => {
        called = true;
        return Promise.resolve(new Response(null, { status: 201 }));
      },
      keys,
      { ...subscription, endpoint: "https://internal.example/hook" },
      {},
      "https://app.example",
      1_000,
    );
    expect(outcome).toBe("failed");
    expect(called).toBe(false);
  });
});

describe("isPushEndpoint", () => {
  it("knows the push services of the common browsers", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(isPushEndpoint("https://web.push.apple.com/x")).toBe(true);
    expect(
      isPushEndpoint("https://wns2-by3p.notify.windows.com/w/?token=x"),
    ).toBe(true);
    expect(
      isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"),
    ).toBe(true);
    expect(isPushEndpoint("https://evil.example/fcm.googleapis.com")).toBe(
      false,
    );
    expect(isPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
  });
});
