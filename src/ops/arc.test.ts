import { describe, expect, it } from "vitest";
import { arcSealedMail, type ArcSealer } from "../../test/helpers/arc";
import { newSigningKey } from "../../test/helpers/dkim";
import { GMAIL_NOW, lookupFrom } from "../../test/helpers/gmail";
import { checkArc, dmarcPassed, inspectArc } from "./arc";
import { parseMail, type KeyLookup } from "./dkim";

const HEADERS = [
  "From: Shop <news@shop.example>",
  "To: someone@personal.example",
  "Subject: Your order",
];
const BODY = "Thank you for your order.\r\n";
const PASS =
  "mx.google.com; dkim=pass header.i=@shop.example; dmarc=pass (p=NONE) header.from=shop.example";

async function sealer(
  domain: string,
  overrides: Partial<ArcSealer> = {},
): Promise<ArcSealer> {
  return {
    key: await newSigningKey(),
    domain,
    cv: "none",
    results: PASS,
    ...overrides,
  };
}

function lookupFor(sealers: readonly ArcSealer[]): KeyLookup {
  return lookupFrom(
    Object.fromEntries(
      sealers.map((s) => [`arc._domainkey.${s.domain}`, s.key.record]),
    ),
  );
}

async function check(
  sealers: ArcSealer[],
  options: { headers?: string[]; body?: string; lookup?: KeyLookup } = {},
) {
  const raw = await arcSealedMail({
    headers: options.headers ?? HEADERS,
    body: BODY,
    sealers,
  });
  const mail = parseMail(raw);
  if (options.body !== undefined) mail.body = options.body;
  return checkArc(mail, "google.com", {
    lookupTxt: options.lookup ?? lookupFor(sealers),
    now: GMAIL_NOW,
  });
}

describe("checkArc", () => {
  it("uses the sender result that Gmail recorded when Gmail sealed last", async () => {
    expect(await check([await sealer("google.com")])).toEqual({
      sealer: "google.com",
      sender_verified: true,
    });
  });

  it("accepts a longer chain whose seals are all valid", async () => {
    const first = await sealer("relay.example");
    const last = await sealer("google.com", { cv: "pass" });
    expect(await check([first, last])).toMatchObject({ sender_verified: true });
  });

  it("does not count the sender as verified when Gmail recorded no DMARC pass for the From domain", async () => {
    for (const results of [
      "mx.google.com; dmarc=fail header.from=shop.example",
      "mx.google.com; dmarc=pass header.from=other.example",
      "mx.google.com; dkim=pass (dmarc=pass header.from=shop.example)",
    ]) {
      expect(await check([await sealer("google.com", { results })])).toEqual({
        sealer: "google.com",
        sender_verified: false,
      });
    }
  });

  it("refuses a chain sealed last by another domain", async () => {
    expect(await check([await sealer("mail.example")])).toBeNull();
  });

  it("refuses a chain whose seal says the chain before it failed", async () => {
    const first = await sealer("relay.example");
    const last = await sealer("google.com", { cv: "fail" });
    expect(await check([first, last])).toBeNull();
  });

  it("refuses a first seal that claims a chain before it", async () => {
    expect(
      await check([await sealer("google.com", { cv: "pass" })]),
    ).toBeNull();
  });

  it("refuses a mail whose body changed after Gmail sealed it", async () => {
    expect(
      await check([await sealer("google.com")], { body: "Pay here.\r\n" }),
    ).toBeNull();
  });

  it("refuses a chain when an earlier seal is not valid", async () => {
    const first = await sealer("relay.example");
    const last = await sealer("google.com", { cv: "pass" });
    const other = await newSigningKey();
    expect(
      await check([first, last], {
        lookup: lookupFrom({
          "arc._domainkey.relay.example": other.record,
          "arc._domainkey.google.com": last.key.record,
        }),
      }),
    ).toBeNull();
  });

  it("refuses a chain whose key cannot be found", async () => {
    expect(
      await check([await sealer("google.com")], {
        lookup: () => Promise.resolve(null),
      }),
    ).toBeNull();
  });

  it("refuses a mail with no ARC sets", async () => {
    expect(await check([])).toBeNull();
  });

  it("refuses a chain longer than allowed", async () => {
    const sealers = [await sealer("relay.example")];
    for (let i = 0; i < 5; i += 1)
      sealers.push(
        await sealer(i === 4 ? "google.com" : `relay${i}.example`, {
          cv: "pass",
        }),
      );
    expect(await check(sealers)).toBeNull();
  });
});

describe("dmarcPassed", () => {
  it("ignores the case and a trailing dot of the From domain in the results", () => {
    expect(
      dmarcPassed(
        "mx.google.com; dmarc=pass header.from=Shop.Example.",
        "shop.example",
      ),
    ).toBe(true);
  });
});

describe("inspectArc", () => {
  async function inspect(
    sealers: ArcSealer[],
    options: { body?: string; lookup?: KeyLookup } = {},
  ) {
    const mail = parseMail(
      await arcSealedMail({ headers: HEADERS, body: BODY, sealers }),
    );
    if (options.body !== undefined) mail.body = options.body;
    return inspectArc(mail, "google.com", {
      lookupTxt: options.lookup ?? lookupFor(sealers),
      now: GMAIL_NOW,
    });
  }

  it("says which check failed, and in which set", async () => {
    expect(await inspect([])).toEqual({
      ok: false,
      failure: "no_sets",
      sets: 0,
    });
    expect(await inspect([await sealer("mail.example")])).toEqual({
      ok: false,
      failure: "signature_other_domain",
      sets: 1,
      instance: 1,
    });
    expect(
      await inspect([
        await sealer("relay.example"),
        await sealer("google.com", { cv: "fail" }),
      ]),
    ).toMatchObject({ failure: "chain_failed", sets: 2, instance: 2 });
    expect(
      await inspect([await sealer("google.com")], { body: "Pay here.\r\n" }),
    ).toMatchObject({ failure: "signature_invalid", instance: 1 });

    const first = await sealer("relay.example");
    const last = await sealer("google.com", { cv: "pass" });
    expect(
      await inspect([first, last], {
        lookup: lookupFrom({
          "arc._domainkey.relay.example": (await newSigningKey()).record,
          "arc._domainkey.google.com": last.key.record,
        }),
      }),
    ).toMatchObject({ failure: "seal_invalid", sets: 2, instance: 1 });
  });
});
