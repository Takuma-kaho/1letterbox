import { describe, expect, it } from "vitest";
import signedExample from "../../../test/fixtures/mails/rfc8463-signed.eml?raw";
import {
  newSigningKey,
  signMail,
  type SigningKey,
} from "../../../test/helpers/dkim";
import {
  canonicalBody,
  canonicalHeader,
  fromDomainOf,
  isAligned,
  isSenderVerified,
  parseMail,
  parseTags,
  verifySignature,
  type KeyLookup,
} from "./dkim";

// The DNS records of the example in RFC 8463, Appendix A.2.
const RFC_KEYS: Record<string, string> = {
  "brisbane._domainkey.football.example.com":
    "v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
  "test._domainkey.football.example.com":
    "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDkHlOQoBTzWRiGs5V6NpP3idY6Wk08a5qhdR6wy5bdOKb2jLQiY/J16JYi0Qvx/byYzCNb3W91y3FutACDfzwQ/BC/e/8uBsCR+yz1Lxj+PL6lHvqMKrM3rG4hstT5QjvHO9PzoxZyVYLzBfO2EeC3Ip3G+2kryOTIKT+l/K4w3QIDAQAB",
};
const NOW = Date.UTC(2026, 10, 30);

function lookupFrom(records: Record<string, string>): KeyLookup {
  return (name) => {
    const record = records[name];
    return Promise.resolve(record === undefined ? [] : [record]);
  };
}

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("DKIM with the signed example of RFC 8463", () => {
  const mail = parseMail(bytes(signedExample));
  const signatures = mail.headers.filter((f) => f.name === "DKIM-Signature");
  const deps = { lookupTxt: lookupFrom(RFC_KEYS), now: NOW };

  it("verifies the ed25519-sha256 signature", async () => {
    const [ed25519] = signatures;
    if (ed25519 === undefined) throw new Error("No signature.");
    expect(await verifySignature(mail, ed25519, deps)).toBe(
      "football.example.com",
    );
  });

  it("verifies the rsa-sha256 signature", async () => {
    const [, rsa] = signatures;
    if (rsa === undefined) throw new Error("No signature.");
    expect(await verifySignature(mail, rsa, deps)).toBe("football.example.com");
  });

  it("verifies the sender, as the From domain is the signing domain", async () => {
    expect(await isSenderVerified(bytes(signedExample), deps)).toBe(true);
  });

  it("does not verify a mail whose body was changed", async () => {
    const changed = signedExample.replace(
      "Are you hungry yet?",
      "Send money now.",
    );
    expect(await isSenderVerified(bytes(changed), deps)).toBe(false);
  });

  it("does not verify a mail whose signed header was changed", async () => {
    const changed = signedExample.replace(
      "Is dinner ready?",
      "Urgent: reset your password",
    );
    expect(await isSenderVerified(bytes(changed), deps)).toBe(false);
  });

  it("does not verify when the key cannot be found or the lookup fails", async () => {
    expect(
      await isSenderVerified(bytes(signedExample), {
        lookupTxt: lookupFrom({}),
        now: NOW,
      }),
    ).toBe(false);
    expect(
      await isSenderVerified(bytes(signedExample), {
        lookupTxt: () => Promise.resolve(null),
        now: NOW,
      }),
    ).toBe(false);
  });

  it("does not use a revoked key or a key of another type", async () => {
    const revoked = lookupFrom({
      "brisbane._domainkey.football.example.com": "v=DKIM1; k=ed25519; p=",
      "test._domainkey.football.example.com":
        "v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
    });
    expect(
      await isSenderVerified(bytes(signedExample), {
        lookupTxt: revoked,
        now: NOW,
      }),
    ).toBe(false);
  });
});

describe("DKIM rules", () => {
  let key: SigningKey;
  const headers = (from = "Sender <news@mail.example.com>") => [
    `From: ${from}`,
    "To: someone@agent.example.org",
    "Subject: Hello",
  ];
  const body = "Hello there.\r\n";

  async function verified(
    options: {
      tags?: string;
      from?: string;
      record?: string;
      extraHeaders?: string[];
      now?: number;
    } = {},
  ): Promise<boolean> {
    key = await newSigningKey(options.record ?? "");
    const raw = await signMail({
      key,
      headers: [...headers(options.from), ...(options.extraHeaders ?? [])],
      body,
      tags:
        options.tags ??
        "v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; s=sel; h=from:to:subject;",
    });
    return isSenderVerified(raw, {
      lookupTxt: lookupFrom({ "sel._domainkey.example.com": key.record }),
      now: options.now ?? NOW,
    });
  }

  it("verifies a From domain under the signing domain", async () => {
    expect(await verified()).toBe(true);
  });

  it("does not verify a From domain the signing domain does not match", async () => {
    expect(await verified({ from: "Bank <alert@bank.example.net>" })).toBe(
      false,
    );
  });

  it("does not verify a mail with two From fields", async () => {
    expect(await verified({ extraHeaders: ["From: other@example.com"] })).toBe(
      false,
    );
  });

  it("does not count a signature that covers only part of the body (l=)", async () => {
    expect(
      await verified({
        tags: "v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; s=sel; h=from:to:subject; l=5;",
      }),
    ).toBe(false);
  });

  it("does not count an expired signature, and counts one not expired yet", async () => {
    const tags = (x: number) =>
      `v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; s=sel; h=from:to:subject; x=${String(x)};`;
    expect(await verified({ tags: tags(NOW / 1000 - 1) })).toBe(false);
    expect(await verified({ tags: tags(NOW / 1000 + 60) })).toBe(true);
  });

  it("does not count a signature that does not sign From", async () => {
    expect(
      await verified({
        tags: "v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; s=sel; h=to:subject;",
      }),
    ).toBe(false);
  });

  it("does not count an identity outside the signing domain", async () => {
    expect(
      await verified({
        tags: "v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; i=@example.net; s=sel; h=from:to:subject;",
      }),
    ).toBe(false);
  });

  it("does not count a subdomain identity when the key says t=s", async () => {
    const tags =
      "v=1; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; i=@mail.example.com; s=sel; h=from:to:subject;";
    expect(await verified({ tags })).toBe(true);
    expect(await verified({ tags, record: "t=s; " })).toBe(false);
  });

  it("does not use a key limited to other hashes or services", async () => {
    expect(await verified({ record: "h=sha1; " })).toBe(false);
    expect(await verified({ record: "s=other; " })).toBe(false);
    expect(await verified({ record: "s=email; " })).toBe(true);
  });

  it("does not count rsa-sha1 or a version other than 1", async () => {
    expect(
      await verified({
        tags: "v=1; a=rsa-sha1; c=relaxed/relaxed; d=example.com; s=sel; h=from:to:subject;",
      }),
    ).toBe(false);
    expect(
      await verified({
        tags: "v=2; a=ed25519-sha256; c=relaxed/relaxed; d=example.com; s=sel; h=from:to:subject;",
      }),
    ).toBe(false);
  });

  it("does not look up a selector or domain that is not a host name", async () => {
    let looked = false;
    const raw = bytes(
      "DKIM-Signature: v=1; a=ed25519-sha256; d=example.com/evil; s=sel; h=from; bh=x; b=y\r\nFrom: a@example.com\r\n\r\nHi\r\n",
    );
    const result = await isSenderVerified(raw, {
      lookupTxt: () => {
        looked = true;
        return Promise.resolve([]);
      },
      now: NOW,
    });
    expect(result).toBe(false);
    expect(looked).toBe(false);
  });

  it("does not verify a mail without any signature", async () => {
    expect(
      await isSenderVerified(bytes("From: a@example.com\r\n\r\nHi\r\n"), {
        lookupTxt: lookupFrom({}),
        now: NOW,
      }),
    ).toBe(false);
  });
});

describe("canonical forms (RFC 6376, 3.4.5)", () => {
  it("makes the relaxed and simple bodies of the RFC example", () => {
    const body = " C \r\nD \t E\r\n\r\n\r\n";
    expect(canonicalBody(body, "relaxed")).toBe(" C\r\nD E\r\n");
    expect(canonicalBody(body, "simple")).toBe(" C \r\nD \t E\r\n");
  });

  it("treats an empty body as CRLF when simple, and empty when relaxed", () => {
    expect(canonicalBody("", "simple")).toBe("\r\n");
    expect(canonicalBody("\r\n\r\n", "relaxed")).toBe("");
  });

  it("adds a CRLF to a last line without one", () => {
    expect(canonicalBody("abc", "simple")).toBe("abc\r\n");
  });

  it("makes the relaxed headers of the RFC example", () => {
    expect(canonicalHeader({ name: "A", raw: "A: X" }, "relaxed")).toBe("a:X");
    expect(
      canonicalHeader({ name: "B", raw: "B : Y\t\r\n\tZ  " }, "relaxed"),
    ).toBe("b:Y Z");
    expect(canonicalHeader({ name: "B", raw: "B : Y" }, "simple")).toBe(
      "B : Y",
    );
  });
});

describe("parseMail", () => {
  it("unfolds nothing but joins continuation lines to their field, and turns LF into CRLF", () => {
    const mail = parseMail(bytes("Subject: a\n b\nX: 1\n\nBody\n"));
    expect(mail.headers).toEqual([
      { name: "Subject", raw: "Subject: a\r\n b" },
      { name: "X", raw: "X: 1" },
    ]);
    expect(mail.body).toBe("Body\r\n");
  });

  it("keeps 8-bit bytes one to one", () => {
    const mail = parseMail(
      new Uint8Array([
        0x41, 0x3a, 0x20, 0xe3, 0x81, 0x82, 0x0d, 0x0a, 0x0d, 0x0a,
      ]),
    );
    expect(mail.headers[0]?.raw).toBe("A: ã\u0081\u0082");
  });

  it("keeps every byte of a mail longer than one conversion chunk", () => {
    const body = new Uint8Array(20_000).fill(0xff);
    const raw = new Uint8Array([...bytes("A: 1\r\n\r\n"), ...body]);
    const mail = parseMail(raw);
    expect(mail.body.length).toBe(20_000);
    expect(mail.body).toBe("\u00ff".repeat(20_000));
  });

  it("treats a mail without a blank line as headers only", () => {
    expect(parseMail(bytes("A: 1")).body).toBe("");
  });
});

describe("fromDomainOf and isAligned", () => {
  const from = (value: string) =>
    fromDomainOf([{ name: "From", raw: `From: ${value}` }]);

  it("reads the domain of one address, in lower case", () => {
    expect(from("Joe <joe@Football.Example.COM>")).toBe("football.example.com");
    expect(from("joe@example.com.")).toBe("example.com");
    expect(from('"a@evil.example" <joe@example.com>')).toBe("example.com");
  });

  it("returns null for several addresses or no address", () => {
    expect(from("<a@example.com>, <b@example.net>")).toBeNull();
    expect(from("a@example.com, b@example.net")).toBeNull();
    expect(from("undisclosed")).toBeNull();
    expect(fromDomainOf([])).toBeNull();
  });

  it("aligns the same domain and parent or child domains only", () => {
    expect(isAligned("example.com", "example.com")).toBe(true);
    expect(isAligned("example.com", "mail.example.com")).toBe(true);
    expect(isAligned("mail.example.com", "example.com")).toBe(true);
    expect(isAligned("example.com", "badexample.com")).toBe(false);
    expect(isAligned("example.com", "example.net")).toBe(false);
  });
});

describe("parseTags", () => {
  it("reads tags and unfolds values", () => {
    expect(parseTags(" a=1;\r\n b = x y ;")).toEqual(
      new Map([
        ["a", "1"],
        ["b", "x y"],
      ]),
    );
  });

  it("refuses a repeated tag or a part without =", () => {
    expect(parseTags("a=1; a=2")).toBeNull();
    expect(parseTags("a=1; junk")).toBeNull();
  });
});
