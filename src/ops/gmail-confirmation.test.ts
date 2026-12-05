import { describe, expect, it } from "vitest";
import { GMAIL_NOW, gmailConfirmation } from "../../test/helpers/gmail";
import { readGmailConfirmation } from "./gmail-confirmation";

const ACCOUNT = "someone@personal.example";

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
