import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  importSecretKey,
  sha256Hex,
  signHmacHex,
  timingSafeEqualText,
  verifyHmacHex,
} from "./crypto";

function randomKeyBase64(bytes = 32): string {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))),
  );
}

describe("importSecretKey", () => {
  it("rejects a key that is not 32 bytes", async () => {
    await expect(importSecretKey(randomKeyBase64(16))).rejects.toThrow();
  });
});

describe("encryptSecret and decryptSecret", () => {
  it("decrypt what was encrypted with the same key and context", async () => {
    const key = await importSecretKey(randomKeyBase64());
    const sealed = await encryptSecret(key, "123456", "codes.value");
    expect(await decryptSecret(key, sealed, "codes.value")).toBe("123456");
  });

  it("do not keep the plaintext in the stored value", async () => {
    const key = await importSecretKey(randomKeyBase64());
    const sealed = await encryptSecret(
      key,
      "plain-secret-value",
      "codes.value",
    );
    expect(new TextDecoder().decode(sealed)).not.toContain(
      "plain-secret-value",
    );
  });

  it("give a different value each time, even for the same secret", async () => {
    const key = await importSecretKey(randomKeyBase64());
    const a = await encryptSecret(key, "same", "codes.value");
    const b = await encryptSecret(key, "same", "codes.value");
    expect(a).not.toEqual(b);
  });

  it("fail when the value is decrypted for another column", async () => {
    const key = await importSecretKey(randomKeyBase64());
    const sealed = await encryptSecret(key, "123456", "codes.value");
    await expect(
      decryptSecret(key, sealed, "mail_connections.send_secret"),
    ).rejects.toThrow();
  });

  it("fail when the stored value was changed", async () => {
    const key = await importSecretKey(randomKeyBase64());
    const sealed = await encryptSecret(key, "123456", "codes.value");
    sealed[sealed.length - 1] = (sealed[sealed.length - 1] ?? 0) ^ 1;
    await expect(decryptSecret(key, sealed, "codes.value")).rejects.toThrow();
  });

  it("fail with another key", async () => {
    const sealed = await encryptSecret(
      await importSecretKey(randomKeyBase64()),
      "123456",
      "codes.value",
    );
    await expect(
      decryptSecret(
        await importSecretKey(randomKeyBase64()),
        sealed,
        "codes.value",
      ),
    ).rejects.toThrow();
  });

  it("fail for an unknown format version", async () => {
    const key = await importSecretKey(randomKeyBase64());
    const sealed = await encryptSecret(key, "123456", "codes.value");
    sealed[0] = 2;
    await expect(decryptSecret(key, sealed, "codes.value")).rejects.toThrow();
  });
});

describe("sha256Hex", () => {
  it("matches the published SHA-256 value of 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("timingSafeEqualText", () => {
  it("is true only for the same text, including texts of different lengths", async () => {
    expect(await timingSafeEqualText("key-1", "key-1")).toBe(true);
    expect(await timingSafeEqualText("key-1", "key-2")).toBe(false);
    expect(await timingSafeEqualText("key-1", "key-1-longer")).toBe(false);
  });
});

describe("signHmacHex and verifyHmacHex", () => {
  it("verifies signatures bound to the exact payload and key", async () => {
    const keyA = randomKeyBase64();
    const keyB = randomKeyBase64();
    const sig = await signHmacHex(keyA, "mail-html:v1:m_1:0:999999");
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyHmacHex(keyA, "mail-html:v1:m_1:0:999999", sig)).toBe(
      true,
    );
    expect(await verifyHmacHex(keyA, "mail-html:v1:m_1:1:999999", sig)).toBe(
      false,
    );
    expect(await verifyHmacHex(keyB, "mail-html:v1:m_1:0:999999", sig)).toBe(
      false,
    );
    expect(await verifyHmacHex(keyA, "mail-html:v1:m_1:0:999999", "bad")).toBe(
      false,
    );
    await expect(signHmacHex(randomKeyBase64(16), "payload")).rejects.toThrow();
  });
});
