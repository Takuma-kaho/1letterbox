import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../test/helpers/clock";
import { withAppDb } from "../../../test/helpers/app";
import { withDb } from "../../../test/helpers/db";
import { rawBytesStream, rawMailStream } from "../../../test/helpers/mail";
import { GMAIL_NOW, gmailConfirmation } from "../../../test/helpers/gmail";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { addressRow, userRow } from "../../../test/helpers/rows";
import { decryptSecret, importSecretKey } from "../../shared/crypto";
import { MailConnectionId, newId, randomPart } from "../../shared/ids";
import { MailJob } from "../../shared/mail-job";
import type { AddressRow } from "../../store/addresses";
import { insertAddress } from "../../store/addresses";
import type { Db } from "../../store/db";
import {
  findMailConnection,
  insertMailConnection,
  type MailConnectionRow,
} from "../../store/mail-connections";
import { getUser, insertUser } from "../../store/users";
import { CONFIRM_CODE_CONTEXT } from "../connections/mail-connections";
import { decideRecipientInStore, receiveMail } from "./receive-mail";

const FORWARD = "fwd0000000000000000000001@agent.example.com";

/** A personal address and its connection, forwarded to FORWARD. */
function addConnection(
  db: Db,
  status: MailConnectionRow["status"],
  forward = FORWARD,
) {
  const personal = addressRow({
    address: `someone${randomPart(6)}@personal.example`,
    kind: "personal",
  });
  insertAddress(db, personal);
  const connection: MailConnectionRow = {
    id: newId(MailConnectionId),
    address_id: personal.id,
    mail_service: "gmail",
    forward_address: forward,
    confirm_code: null,
    status,
    last_received_at: null,
    send_method: null,
    send_secret: null,
    send_account: null,
    send_status: "not_connected",
    created_at: 1,
  };
  insertMailConnection(db, connection);
  return { personal, connection };
}

afterEach(() => {
  vi.restoreAllMocks();
});

function decide(db: Db, to: string) {
  return decideRecipientInStore({ db, clock: new FakeClock() }, to);
}

describe("decideRecipientInStore", () => {
  it("accepts an active dedicated address, whatever the case and spaces of the recipient", async () => {
    const [decision, address] = await withDb((db) => {
      insertUser(db, userRow());
      const address = addressRow();
      insertAddress(db, address);
      return [decide(db, " TEST0ADDR1@Agent.Example.com "), address] as const;
    });
    expect(decision).toMatchObject({
      kind: "accept",
      address_id: address.id,
      received_at: new FakeClock().now(),
    });
    expect(decision.kind === "accept" && decision.mail_id).toMatch(/^m_/);
  });

  it("accepts a paused dedicated address, so its mail can be quarantined", async () => {
    const decision = await withDb((db) => {
      insertUser(db, userRow());
      insertAddress(db, addressRow({ status: "paused" }));
      return decide(db, "test0addr1@agent.example.com");
    });
    expect(decision.kind).toBe("accept");
  });

  it.each<[string, Partial<AddressRow> | null]>([
    ["a deleted address", { status: "deleted" }],
    ["a personal address", { kind: "personal" }],
    ["an address that was never issued", null],
  ])("refuses %s", async (_name, overrides) => {
    const decision = await withDb((db) => {
      insertUser(db, userRow());
      if (overrides !== null) insertAddress(db, addressRow(overrides));
      return decide(db, "test0addr1@agent.example.com");
    });
    expect(decision).toEqual({ kind: "refuse" });
  });

  it.each(["waiting_confirm", "connected"] as const)(
    "takes mail at the forward address of a connection that is %s, as personal mail",
    async (status) => {
      const [decision, added] = await withDb((db) => {
        insertUser(db, userRow());
        const added = addConnection(db, status);
        return [decide(db, FORWARD.toUpperCase()), added] as const;
      });
      expect(decision).toMatchObject({
        kind: "accept",
        address_id: added.personal.id,
        connection: {
          id: added.connection.id,
          status,
          personal_address: added.personal.address,
        },
      });
    },
  );

  it("refuses mail at the forward address of a disconnected connection", async () => {
    const decision = await withDb((db) => {
      insertUser(db, userRow());
      addConnection(db, "disconnected");
      return decide(db, FORWARD);
    });
    expect(decision).toEqual({ kind: "refuse" });
  });

  it("refuses everything before the user exists", async () => {
    const decision = await withDb((db) => {
      insertAddress(db, addressRow());
      return decide(db, "test0addr1@agent.example.com");
    });
    expect(decision).toEqual({ kind: "refuse" });
  });
});

describe("receiveMail", () => {
  it("keeps the raw mail under the user and mail IDs, and queues it for verify", async () => {
    const address = addressRow({ address: "recv0addr1@agent.example.com" });
    const userId = await withAppDb((db) => {
      if (getUser(db) === null) insertUser(db, userRow());
      insertAddress(db, address);
      return getUser(db)?.id;
    });
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const outcome = await receiveMail(env, {
      to: address.address,
      raw: rawMailStream("Subject: Hello\r\n\r\nBody"),
    });
    expect(outcome).toEqual({ kind: "accepted" });
    expect(send).toHaveBeenCalledTimes(1);
    const job = MailJob.parse(send.mock.calls[0]?.[0]);
    expect(job).toMatchObject({ stage: "verify", address_id: address.id });
    expect(job.raw_key).toBe(`${String(userId)}/${job.mail_id}/raw`);
    const stored = await env.FILES.get(job.raw_key);
    expect(await stored?.text()).toBe("Subject: Hello\r\n\r\nBody");
  });

  it("stores and queues nothing for a refused mail", async () => {
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const put = vi.spyOn(env.FILES, "put");
    const outcome = await receiveMail(env, {
      to: "nobody@agent.example.com",
      raw: rawMailStream("Subject: Hello\r\n\r\nBody"),
    });
    expect(outcome).toEqual({ kind: "refused" });
    expect(send).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps Gmail's confirmation code for the screen and does not keep the mail", async () => {
    const forward = "fwd0000000000000000000002@agent.example.com";
    const added = await withAppDb((db) => {
      if (getUser(db) === null) insertUser(db, userRow());
      return addConnection(db, "waiting_confirm", forward);
    });
    const mail = await gmailConfirmation({
      account: added.personal.address,
      code: "246813579",
    });
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const put = vi.spyOn(env.FILES, "put");
    const outcome = await receiveMail(
      env,
      { to: forward, raw: rawBytesStream(mail.raw) },
      { lookupTxt: mail.lookupTxt, clock: new FakeClock(GMAIL_NOW) },
    );
    expect(outcome).toEqual({ kind: "accepted" });
    expect(send).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    const sealed = await withAppDb(
      (db) => findMailConnection(db, added.connection.id)?.confirm_code,
    );
    if (sealed === null || sealed === undefined) throw new Error("No code.");
    const key = await importSecretKey(TEST_ENCRYPTION_KEY);
    expect(
      await decryptSecret(key, new Uint8Array(sealed), CONFIRM_CODE_CONTEXT),
    ).toBe("246813579");
  });

  it("keeps Gmail's confirm link for the screen when the mail has no code", async () => {
    const forward = "fwd0000000000000000000005@agent.example.com";
    const added = await withAppDb((db) => {
      if (getUser(db) === null) insertUser(db, userRow());
      return addConnection(db, "waiting_confirm", forward);
    });
    const link = "https://mail.google.com/mail/vf-%5Babc%5D-xyz";
    const mail = await gmailConfirmation({
      subject: "Gmail Forwarding Confirmation",
      body: `${added.personal.address} asked to forward mail here.\r\n${link}\r\n`,
    });
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const put = vi.spyOn(env.FILES, "put");
    const outcome = await receiveMail(
      env,
      { to: forward, raw: rawBytesStream(mail.raw) },
      { lookupTxt: mail.lookupTxt, clock: new FakeClock(GMAIL_NOW) },
    );
    // Kept for the screen only: not stored as mail, so it never marks the
    // connection connected.
    expect(outcome).toEqual({ kind: "accepted" });
    expect(send).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    const row = await withAppDb((db) =>
      findMailConnection(db, added.connection.id),
    );
    if (row === null || row.confirm_code === null) throw new Error("No link.");
    expect(row.status).toBe("waiting_confirm");
    const key = await importSecretKey(TEST_ENCRYPTION_KEY);
    expect(
      await decryptSecret(
        key,
        new Uint8Array(row.confirm_code),
        CONFIRM_CODE_CONTEXT,
      ),
    ).toBe(link);
  });

  it("refuses Gmail's confirmation for another account", async () => {
    const forward = "fwd0000000000000000000003@agent.example.com";
    await withAppDb((db) => {
      if (getUser(db) === null) insertUser(db, userRow());
      addConnection(db, "waiting_confirm", forward);
    });
    const mail = await gmailConfirmation({
      account: "stranger@personal.example",
    });
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const outcome = await receiveMail(
      env,
      { to: forward, raw: rawBytesStream(mail.raw) },
      { lookupTxt: mail.lookupTxt, clock: new FakeClock(GMAIL_NOW) },
    );
    expect(outcome).toEqual({ kind: "refused" });
    expect(send).not.toHaveBeenCalled();
  });

  it("queues other mail at a waiting forward address as personal mail of the connection", async () => {
    const forward = "fwd0000000000000000000004@agent.example.com";
    const added = await withAppDb((db) => {
      if (getUser(db) === null) insertUser(db, userRow());
      return addConnection(db, "waiting_confirm", forward);
    });
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const outcome = await receiveMail(env, {
      to: forward,
      raw: rawMailStream("From: a@example.com\r\nSubject: Hi\r\n\r\nBody"),
    });
    expect(outcome).toEqual({ kind: "accepted" });
    expect(MailJob.parse(send.mock.calls[0]?.[0])).toMatchObject({
      stage: "verify",
      address_id: added.personal.id,
      connection_id: added.connection.id,
    });
  });
});
