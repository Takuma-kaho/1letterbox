import { afterEach, expect, it, vi } from "vitest";
import { passkey } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("converts WebAuthn options and proofs without native JSON codecs", async () => {
  vi.stubGlobal("PublicKeyCredential", class {});
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const common = {
    id: "AQID",
    rawId: bytes,
    type: "public-key",
    authenticatorAttachment: "platform",
    getClientExtensionResults: () => ({}),
  };
  const create = vi.fn<(options: unknown) => Promise<unknown>>(() =>
    Promise.resolve({
      ...common,
      response: {
        clientDataJSON: bytes,
        attestationObject: bytes,
        getTransports: () => ["internal", "hybrid"],
      },
    }),
  );
  const get = vi.fn<(options: unknown) => Promise<unknown>>(() =>
    Promise.resolve({
      ...common,
      response: {
        clientDataJSON: bytes,
        authenticatorData: bytes,
        signature: bytes,
        userHandle: bytes,
      },
    }),
  );
  vi.stubGlobal("navigator", { credentials: { create, get } });
  const registration = {
    challenge: "AQID",
    rp: { name: "1LetterBox" },
    user: { id: "AQID", name: "Work", displayName: "Work" },
    pubKeyCredParams: [{ alg: -7, type: "public-key" }],
  };
  const login = {
    challenge: "AQID",
    allowCredentials: [
      { id: "AQID", type: "public-key", transports: ["internal", "hybrid"] },
    ],
  };
  const submitted: unknown[] = [];
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    if (path === "/auth/options")
      return Promise.resolve(
        Response.json({ options: submitted.length ? login : registration }),
      );
    expect(path).toBe("/auth/verify");
    if (typeof init.body !== "string") throw Error("Expected JSON");
    submitted.push(JSON.parse(init.body));
    return Promise.resolve(Response.json({ url: "/" }));
  });
  await passkey("enable");
  await passkey("login");
  expect(create.mock.calls[0]?.[0]).toMatchObject({
    publicKey: { challenge: bytes, user: { id: bytes } },
  });
  expect(get.mock.calls[0]?.[0]).toMatchObject({
    publicKey: {
      allowCredentials: [{ id: bytes, transports: ["internal", "hybrid"] }],
    },
  });
  expect(submitted).toMatchObject([
    {
      response: {
        rawId: "AQID",
        authenticatorAttachment: "platform",
        response: {
          attestationObject: "AQID",
          transports: ["internal", "hybrid"],
        },
      },
    },
    { response: { response: { signature: "AQID", userHandle: "AQID" } } },
  ]);
});
