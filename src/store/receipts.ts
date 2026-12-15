// The queue carries no mutable decisions. Reload the receipt on each delivery.
// See docs/04_design/02_internal/01_data_structure.md「5-3. Queuesに入れる形」
import type { UserId } from "../shared/ids";
import { MailJob, type HostedJob } from "../shared/mail-job";
import { findAddress } from "./addresses";
import { findMailConnection } from "./mail-connections";
import { rawMailKey } from "./files";
import type { Db } from "./db";

export type Receipt = {
  job: MailJob;
  retry_at: number;
  /** Number of actual claims for this stage, including its initial run. */
  attempts: number;
  lease?: string;
};
/** Anchor cleanup to intake, even when a stage advances or is redelivered. */
export function receiptDeadline(job: MailJob) {
  return job.received_at + 24 * 60 * 60 * 1000;
}
export const RETRY_MS = 5 * 60 * 1000;

export function saveReceipt(kv: SyncKvStorage, job: MailJob, now: number) {
  kv.put<Receipt>("job:" + job.mail_id, {
    job,
    retry_at: now + RETRY_MS,
    attempts: 0,
  });
}

export function delivery(user_id: UserId, job: MailJob): HostedJob {
  return { user_id, receipt_id: job.mail_id, stage: job.stage };
}

/** Do not let old deliveries run after the address or forwarding link is gone. */
export function currentJob(db: Db, kv: SyncKvStorage, msg: HostedJob) {
  const receipt = kv.get<Receipt>("job:" + msg.receipt_id);
  if (!receipt) return null;
  const job = MailJob.parse(receipt.job);
  if (
    job.stage !== msg.stage ||
    job.mail_id !== msg.receipt_id ||
    job.raw_key !== rawMailKey(msg.user_id, msg.receipt_id)
  )
    return null;
  const address = findAddress(db, job.address_id);
  if (!address || address.status === "deleted") return null;
  let recipient = address.address;
  if (job.connection_id) {
    const link = findMailConnection(db, job.connection_id);
    if (
      !link ||
      link.status === "disconnected" ||
      link.address_id !== address.id
    )
      return null;
    recipient = link.forward_address;
  }
  return { receipt, recipient };
}
