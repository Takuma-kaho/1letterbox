// Receiving mail at the email entry: decide whether to take the mail, keep the
// raw mail in the file store, and put it on the queue for the first stage.
// Mail to an address that was never issued, or was deleted, is refused, so the
// sender learns nothing more than "no such address".
// A forward address of personal mail takes mail while its connection is not
// disconnected. While it waits for confirmation, Gmail's confirmation mail is
// only read for its code; it is not kept as mail.
// See docs/04_design/02_internal/03_processing_logic.md「3-1. 受け付け（emailの入口）」
import { recipientRoute } from "../../store/directory";
import { edition } from "../../shared/tenant";
import { delivery } from "../../store/receipts";
import { filesFor } from "../../store/personal-files";
import { lookupTxt } from "../../external/dns";
import { systemClock, type Clock } from "../../shared/clock";
import { encryptSecret, importSecretKey } from "../../shared/crypto";
import {
  MailId,
  newId,
  type AddressId,
  type MailConnectionId,
  type MailId as MailIdType,
  type UserId,
} from "../../shared/ids";
import { logEvent } from "../../shared/logger";
import type { MailJob } from "../../shared/mail-job";
import { findAddress, findAddressByAddress } from "../../store/addresses";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import { putFile, rawMailKey } from "../../store/files";
import {
  findMailConnectionByForwardAddress,
  saveConfirmCode,
} from "../../store/mail-connections";
import { sendMailJob } from "../../store/mail-queue";
import { getUser } from "../../store/users";
import type { KeyLookup } from "./dkim";
import { readGmailConfirmation } from "../connections/gmail-confirmation";
import { CONFIRM_CODE_CONTEXT } from "../connections/mail-connections";

export type IncomingMail = {
  /** The envelope recipient. */
  to: string;
  raw: ReadableStream<Uint8Array>;
};
export type ReceiveOutcome = { kind: "accepted" } | { kind: "refused" };

export type RecipientDecision =
  | {
      kind: "accept";
      user_id: UserId;
      address_id: AddressId;
      mail_id: MailIdType;
      received_at: number;
      /** Set when the mail came to the forward address of a personal mailbox. */
      connection?: {
        id: MailConnectionId;
        status: "waiting_confirm" | "connected";
        personal_address: string;
        version?: number;
      };
    }
  | { kind: "refuse" };

export type ReceiveDeps = { lookupTxt: KeyLookup; clock: Clock };

const DEFAULT_DEPS: ReceiveDeps = { lookupTxt, clock: systemClock };

/** Take a mail from the email entry, or refuse it. */
export async function receiveMail(
  env: Env,
  mail: IncomingMail,
  deps: ReceiveDeps = DEFAULT_DEPS,
): Promise<ReceiveOutcome> {
  const scoped = await recipientRoute(env, mail.to);
  if (!scoped) return { kind: "refused" };
  env = scoped;
  const store = getDataStore(env);
  const decision = await store.decideRecipient(mail.to);
  if (decision.kind === "refuse") {
    logEvent("mail_rejected");
    return { kind: "refused" };
  }
  // Read the whole mail first: R2 needs the length of what it stores.
  // Email Routing keeps mails under 25 MB, which fits in memory.
  const raw = await new Response(mail.raw).arrayBuffer();
  const connection = decision.connection;
  if (connection?.status === "waiting_confirm") {
    const confirmation = await readGmailConfirmation(
      new Uint8Array(raw),
      connection.personal_address,
      { lookupTxt: deps.lookupTxt, now: deps.clock.now() },
    );
    if (confirmation.kind === "other_account") {
      logEvent("mail_rejected");
      return { kind: "refused" };
    }
    if (confirmation.kind === "code" || confirmation.kind === "link") {
      // The link is kept where the code goes; the screen tells them apart.
      const value =
        confirmation.kind === "code" ? confirmation.code : confirmation.link;
      const sealed =
        edition(env) === "hosted"
          ? await store.sealIncoming(value, "confirmation")
          : await encryptSecret(
              await importSecretKey(env.ENCRYPTION_KEY),
              value,
              CONFIRM_CODE_CONTEXT,
            );
      if (
        !(await store.saveConfirmCode(
          connection.id,
          new Uint8Array(sealed).buffer,
          connection.version,
        ))
      )
        return { kind: "refused" };
      return { kind: "accepted" };
    }
  }
  const rawKey = rawMailKey(decision.user_id, decision.mail_id);

  const job: MailJob = {
    stage: "verify",
    raw_key: rawKey,
    address_id: decision.address_id,
    received_at: decision.received_at,
    mail_id: decision.mail_id,
    ...(connection === undefined ? {} : { connection_id: connection.id }),
  };
  if (edition(env) === "hosted") {
    if (!(await store.registerReceipt(job, connection?.version)))
      return { kind: "refused" };
    await putFile(filesFor(env), rawKey, raw);
    try {
      await env.MAIL_QUEUE.send(delivery(decision.user_id, job));
    } catch {
      // Once the raw file exists, its durable alarm can replay this same receipt.
      // Rejecting the mail here would invite a second, unrelated intake.
      logEvent("mail_stage_failed", { stage: "verify", count: 1 });
    }
  } else {
    await putFile(filesFor(env), rawKey, raw);
    await sendMailJob(env.MAIL_QUEUE, job);
  }
  return { kind: "accepted" };
}

/** Whether the recipient takes mail. Runs inside the data store. */
export function decideRecipientInStore(
  deps: { db: Db; clock: Clock },
  to: string,
): RecipientDecision {
  const user = getUser(deps.db);
  if (user === null) return { kind: "refuse" };
  const recipient = to.trim().toLowerCase();
  const connection = findMailConnectionByForwardAddress(deps.db, recipient);
  if (connection !== null) {
    const personal = findAddress(deps.db, connection.address_id);
    if (
      connection.status === "disconnected" ||
      personal === null ||
      personal.status === "deleted"
    )
      return { kind: "refuse" };
    return {
      kind: "accept",
      user_id: user.id,
      address_id: personal.id,
      mail_id: newId(MailId),
      received_at: deps.clock.now(),
      connection: {
        id: connection.id,
        status: connection.status,
        personal_address: personal.address,
      },
    };
  }
  const address = findAddressByAddress(deps.db, recipient);
  // A paused address still takes mail: it is quarantined later, so it can be
  // given to the agent after the user checks it.
  if (
    address === null ||
    address.kind !== "dedicated" ||
    address.status === "deleted"
  )
    return { kind: "refuse" };
  return {
    kind: "accept",
    user_id: user.id,
    address_id: address.id,
    mail_id: newId(MailId),
    received_at: deps.clock.now(),
  };
}

/**
 * Keep the confirmation code of a connection that still waits for it.
 * Runs inside the data store.
 */
export function saveConfirmCodeInStore(
  deps: { db: Db },
  connectionId: MailConnectionId,
  sealed: ArrayBuffer,
): void {
  saveConfirmCode(deps.db, connectionId, sealed);
}
