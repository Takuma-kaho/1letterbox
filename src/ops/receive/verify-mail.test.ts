import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import signedExample from "../../../test/fixtures/mails/rfc8463-signed.eml?raw";
import { withAppDb } from "../../../test/helpers/app";
import { arcSealedMail } from "../../../test/helpers/arc";
import { FakeClock } from "../../../test/helpers/clock";
import { newSigningKey } from "../../../test/helpers/dkim";
import { lookupFrom } from "../../../test/helpers/gmail";
import { addressRow } from "../../../test/helpers/rows";
import {
  AddressId,
  MailConnectionId,
  MailId,
  newId,
  randomPart,
} from "../../shared/ids";
import type { MailJob } from "../../shared/mail-job";
import { insertAddress } from "../../store/addresses";
import {
  findMailConnection,
  insertMailConnection,
  type MailConnectionRow,
} from "../../store/mail-connections";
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

/** A connection in the app's store, and a mail Gmail forwarded to it. */
async function forwarded(status: MailConnectionRow["status"]) {
  const personal = addressRow({
    address: `someone${randomPart(6)}@personal.example`,
    kind: "personal",
  });
  const connection: MailConnectionRow = {
    id: newId(MailConnectionId),
    address_id: personal.id,
    mail_service: "gmail",
    forward_address: `${randomPart(24)}@agent.example.com`,
    confirm_code: new ArrayBuffer(4),
    status,
    last_received_at: null,
    send_method: null,
    send_secret: null,
    send_account: null,
    send_status: "not_connected",
    created_at: 1,
  };
  await withAppDb((db) => {
    insertAddress(db, personal);
    insertMailConnection(db, connection);
  });
  const key = await newSigningKey();
  const raw = await arcSealedMail({
    headers: [
      "From: Shop <news@shop.example>",
      `To: ${personal.address}`,
      "Subject: Your order",
    ],
    body: "Thank you.\r\n",
    sealers: [
      {
        key,
        domain: "google.com",
        cv: "none",
        results: "mx.google.com; dmarc=pass header.from=shop.example",
      },
    ],
  });
  return {
    connection,
    raw,
    lookupTxt: lookupFrom({ "arc._domainkey.google.com": key.record }),
  };
}

describe("verifyMail", () => {
  it("reads the raw mail and passes the result to the store stage", async () => {
    const current = job();
    await env.FILES.put(current.raw_key, signedExample);
    expect(await verifyMail(env, current, deps)).toEqual({
      ...current,
      stage: "store",
      sender_verified: true,
    });
  });

  it("marks an unsigned mail as not verified", async () => {
    const current = job();
    await env.FILES.put(current.raw_key, "From: a@example.com\r\n\r\nHi\r\n");
    expect(await verifyMail(env, current, deps)).toMatchObject({
      stage: "store",
      sender_verified: false,
    });
  });

  it("uses Gmail's recorded result for forwarded mail and marks a waiting connection as connected", async () => {
    const { connection, raw, lookupTxt } = await forwarded("waiting_confirm");
    const current = job({
      address_id: connection.address_id,
      connection_id: connection.id,
    });
    await env.FILES.put(current.raw_key, raw);
    expect(
      await verifyMail(env, current, {
        lookupTxt,
        clock: new FakeClock(5_000),
      }),
    ).toMatchObject({ stage: "store", sender_verified: true });
    expect(
      await withAppDb((db) => findMailConnection(db, connection.id)),
    ).toMatchObject({
      status: "connected",
      confirm_code: null,
      last_received_at: 5_000,
    });
  });

  it("does not verify forwarded mail without a valid ARC chain, and leaves the connection waiting", async () => {
    const { connection } = await forwarded("waiting_confirm");
    const current = job({
      address_id: connection.address_id,
      connection_id: connection.id,
    });
    await env.FILES.put(current.raw_key, "From: a@example.com\r\n\r\nHi\r\n");
    expect(await verifyMail(env, current, deps)).toMatchObject({
      stage: "store",
      sender_verified: false,
    });
    expect(
      await withAppDb((db) => findMailConnection(db, connection.id)),
    ).toMatchObject({ status: "waiting_confirm", last_received_at: null });
  });

  it("does not reconnect a disconnected connection", async () => {
    const { connection, raw, lookupTxt } = await forwarded("disconnected");
    const current = job({
      address_id: connection.address_id,
      connection_id: connection.id,
    });
    await env.FILES.put(current.raw_key, raw);
    await verifyMail(env, current, { lookupTxt, clock: new FakeClock() });
    expect(
      (await withAppDb((db) => findMailConnection(db, connection.id)))?.status,
    ).toBe("disconnected");
  });

  it("fails, to be retried, when the raw mail is missing", async () => {
    await expect(verifyMail(env, job(), deps)).rejects.toThrow(
      "The raw mail is missing.",
    );
  });
});
