import { describe, expect, it } from "vitest";
import { GMAIL_NOW, gmailConfirmation } from "../../../test/helpers/gmail";
import {
  isGmailConfirmLink,
  readGmailConfirmation,
} from "./gmail-confirmation";

const ACCOUNT = "someone@personal.example";
const CONFIRM_LINK = "https://mail.google.com/mail/vf-%5BAbC_123-dEf%5D-XyZ_9";
const CANCEL_LINK = "https://mail.google.com/mail/uf-%5BAbC_123-dEf%5D-XyZ_9";

/** Gmail's confirmation as it comes now: a link to confirm, no code (in Japanese). */
function linkOnlyBody(account = ACCOUNT): string {
  return [
    `${account} からメールアドレス`,
    "fwd@agent.example.com にメールを自動転送するリクエストがありました。",
    "",
    `${account} からこのアドレスにメールを自動転送するには、以下のリンクをクリックしてリクエストを確認してください。`,
    "",
    CONFIRM_LINK,
    "",
    "誤ってリンクをクリックしてしまった場合は、次のリンクをクリックして確認をキャンセルしてください。",
    CANCEL_LINK,
    "",
  ].join("\r\n");
}
const LINK_SUBJECT =
  "Gmail Forwarding Confirmation - Receive Mail from someone@personal.example";

async function read(
  options: Parameters<typeof gmailConfirmation>[0],
  account = ACCOUNT,
) {
  const mail = await gmailConfirmation(options);
  return readGmailConfirmation(mail.raw, account, {
    lookupTxt: mail.lookupTxt,
    now: GMAIL_NOW,
  });
}

describe("readGmailConfirmation", () => {
  it("takes the code from Gmail's confirmation for the connected account", async () => {
    expect(await read({ code: "987654321" })).toEqual({
      kind: "code",
      code: "987654321",
    });
  });

  it("takes the code from a subject in full-width brackets when the body has no code", async () => {
    // "（#555666777）Gmail の転送の確認 - someone@personal.example からメールを受信"
    const subject =
      "=?UTF-8?B?77yIIzU1NTY2Njc3N++8iUdtYWlsIOOBrui7oumAgeOBrueiuuiqjSAtIHNvbWVvbmVAcGVyc29uYWwuZXhhbXBsZSDjgYvjgonjg6Hjg7zjg6vjgpLlj5fkv6E=?=";
    expect(
      await read({
        subject,
        body: "someone@personal.example から転送の依頼が届きました。\r\n",
      }),
    ).toEqual({ kind: "code", code: "555666777" });
  });

  it("takes the confirm link from Gmail's confirmation that has no code", async () => {
    expect(await read({ subject: LINK_SUBJECT, body: linkOnlyBody() })).toEqual(
      { kind: "link", link: CONFIRM_LINK },
    );
  });

  it("prefers the link when the mail has both a link and a code", async () => {
    expect(
      await read({
        code: "987654321",
        body: `${ACCOUNT} asked to forward.\r\nConfirmation code: 987654321\r\n${CONFIRM_LINK}\r\n`,
      }),
    ).toEqual({ kind: "link", link: CONFIRM_LINK });
  });

  it("never takes the cancel link", async () => {
    expect(
      await read({
        subject: LINK_SUBJECT,
        body: `${ACCOUNT} asked to forward.\r\n${CANCEL_LINK}\r\n`,
      }),
    ).toEqual({ kind: "not_confirmation" });
  });

  it("tells a link-only confirmation for another Gmail account apart", async () => {
    expect(
      await read({
        subject: "Gmail Forwarding Confirmation",
        body: linkOnlyBody("stranger@personal.example"),
      }),
    ).toEqual({ kind: "other_account" });
  });

  it("does not count a link-only confirmation that is not signed by google.com", async () => {
    expect(
      await read({
        subject: LINK_SUBJECT,
        body: linkOnlyBody(),
        domain: "google.example",
      }),
    ).toEqual({ kind: "not_confirmation" });
  });

  it("matches the account whatever its case", async () => {
    expect(await read({}, "Someone@Personal.Example")).toMatchObject({
      kind: "code",
    });
  });

  it("tells a confirmation for another Gmail account apart", async () => {
    expect(await read({ account: "stranger@personal.example" })).toEqual({
      kind: "other_account",
    });
  });

  it("does not count a confirmation that is not signed by google.com", async () => {
    expect(await read({ domain: "google.example" })).toEqual({
      kind: "not_confirmation",
    });
  });

  it("does not count a mail from another sender, even at google.com", async () => {
    expect(await read({ from: "someone-else@google.com" })).toEqual({
      kind: "not_confirmation",
    });
  });

  it("does not count a mail whose signature cannot be checked", async () => {
    const mail = await gmailConfirmation();
    expect(
      await readGmailConfirmation(mail.raw, ACCOUNT, {
        lookupTxt: () => Promise.resolve(null),
        now: GMAIL_NOW,
      }),
    ).toEqual({ kind: "not_confirmation" });
  });
});

describe("isGmailConfirmLink", () => {
  it("takes Gmail's confirm link", () => {
    expect(isGmailConfirmLink(CONFIRM_LINK)).toBe(true);
  });

  it.each([
    ["the cancel link", CANCEL_LINK],
    ["plain http", "http://mail.google.com/mail/vf-abc"],
    ["another host", "https://mail.google.com.evil.example/mail/vf-abc"],
    ["a look-alike host", "https://mail-google.com/mail/vf-abc"],
    ["a user part", "https://x@mail.google.com/mail/vf-abc"],
    ["a port", "https://mail.google.com:8443/mail/vf-abc"],
    ["another path", "https://mail.google.com/mail/u/0/"],
    ["a confirmation code", "123456789"],
    [
      "something too long",
      `https://mail.google.com/mail/vf-${"a".repeat(2048)}`,
    ],
  ])("refuses %s", (_name, value) => {
    expect(isGmailConfirmLink(value)).toBe(false);
  });
});
