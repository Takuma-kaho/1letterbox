// The job put on the queue for each received mail. It carries where the raw
// mail is and the results of the stages so far, never the content.
// Queue messages come back from outside the code, so they are checked again
// when they are taken off the queue.
// See docs/04_design/02_internal/01_data_structure.md「5-3. Queuesに入れる形（`MailJob`）」
import { z } from "zod";
import { MAIL_STAGES } from "./codes";
import { AddressId, MailConnectionId, MailId, UserId } from "./ids";

export const MailJob = z.strictObject({
  stage: z.enum(MAIL_STAGES),
  raw_key: z.string(),
  address_id: AddressId,
  connection_id: MailConnectionId.optional(),
  received_at: z.number().int(),
  /** Decided at the entry, so the raw mail can be stored under it. */
  mail_id: MailId,
  sender_verified: z.boolean().optional(),
});
export type MailJob = z.infer<typeof MailJob>;

/** Hosted deliveries refer only to a receipt in the named personal store. */
export const HostedJob = z.strictObject({
  user_id: UserId,
  receipt_id: MailId,
  stage: z.enum(MAIL_STAGES),
});
export type HostedJob = z.infer<typeof HostedJob>;
