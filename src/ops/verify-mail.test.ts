import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import signedExample from "../../test/fixtures/mails/rfc8463-signed.eml?raw";
import { FakeClock } from "../../test/helpers/clock";
import { AddressId, MailConnectionId, MailId, newId } from "../shared/ids";
import type { MailJob } from "../shared/mail-job";
import { verifyMail, type VerifyDeps } from "./verify-mail";

const ED25519_RECORD =
  "v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=";

function job(overrides: Partial<MailJob> = {}): MailJob {
  const mailId = newId(MailId);
  return {
    stage: "verify",
    raw_key: `usr_test/${mailId}/raw`,
    address_id: newId(AddressId),
    received_at: 1_000,
    mail_id: mailId,
    ...overrides,
  };
}

const deps: VerifyDeps = {
  lookupTxt: (name) =>
    Promise.resolve(
      name === "brisbane._domainkey.football.example.com"
        ? [ED25519_RECORD]
        : [],
    ),
  clock: new FakeClock(),
};

describe("verifyMail", () => {
  it("reads the raw mail and passes the result to the check stage", async () => {
    const current = job();
    await env.FILES.put(current.raw_key, signedExample);
    expect(await verifyMail(env, current, deps)).toEqual({
      ...current,
      stage: "check",
      sender_verified: true,
    });
  });

  it("marks an unsigned mail as not verified", async () => {
    const current = job();
    await env.FILES.put(current.raw_key, "From: a@example.com\r\n\r\nHi\r\n");
    expect(await verifyMail(env, current, deps)).toMatchObject({
      stage: "check",
      sender_verified: false,
    });
  });

  it("marks forwarded personal mail as not verified until ARC is checked", async () => {
    const current = job({ connection_id: newId(MailConnectionId) });
    expect(await verifyMail(env, current, deps)).toMatchObject({
      stage: "check",
      sender_verified: false,
    });
  });

  it("fails, to be retried, when the raw mail is missing", async () => {
    await expect(verifyMail(env, job(), deps)).rejects.toThrow(
      "The raw mail is missing.",
    );
  });
});
