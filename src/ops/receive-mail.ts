// Receiving mail at the email entry: decide whether to take the mail, keep the
// raw mail in the file store, and put it on the queue for the first stage.
// Mail to an address that was never issued, or was deleted, is refused, so the
// sender learns nothing more than "no such address".
// Forward addresses of personal mail come with Gmail (#27). Until then, only
// dedicated addresses take mail.
// See docs/04_design/02_internal/03_processing_logic.md「3-1. 受け付け（emailの入口）」
import type { Clock } from "../shared/clock";
import {
  MailId,
  newId,
  type AddressId,
  type MailId as MailIdType,
  type UserId,
} from "../shared/ids";
import { logEvent } from "../shared/logger";
import type { MailJob } from "../shared/mail-job";
import { findAddressByAddress } from "../store/addresses";
import { getDataStore } from "../store/data-store";
import type { Db } from "../store/db";
import { putFile, rawMailKey } from "../store/files";
import { sendMailJob } from "../store/mail-queue";
import { getUser } from "../store/users";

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
    }
  | { kind: "refuse" };

/** Take a mail from the email entry, or refuse it. */
export async function receiveMail(
  env: Env,
  mail: IncomingMail,
): Promise<ReceiveOutcome> {
  const decision = await getDataStore(env).decideRecipient(mail.to);
  if (decision.kind === "refuse") {
    logEvent("mail_rejected");
    return { kind: "refused" };
  }
  const rawKey = rawMailKey(decision.user_id, decision.mail_id);
  // Read the whole mail first: R2 needs the length of what it stores.
  // Email Routing keeps mails under 25 MB, which fits in memory.
  await putFile(env.FILES, rawKey, await new Response(mail.raw).arrayBuffer());
  const job: MailJob = {
    stage: "verify",
    raw_key: rawKey,
    address_id: decision.address_id,
    received_at: decision.received_at,
    mail_id: decision.mail_id,
  };
  await sendMailJob(env.MAIL_QUEUE, job);
  return { kind: "accepted" };
}

/** Whether the recipient takes mail. Runs inside the data store. */
export function decideRecipientInStore(
  deps: { db: Db; clock: Clock },
  to: string,
): RecipientDecision {
  const user = getUser(deps.db);
  const address = findAddressByAddress(deps.db, to.trim().toLowerCase());
  // A paused address still takes mail: it is quarantined later, so it can be
  // given to the agent after the user checks it.
  if (
    user === null ||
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
