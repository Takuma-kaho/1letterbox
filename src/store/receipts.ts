// The queue carries no mutable decisions. Reload the receipt on each delivery.
// See docs/04_design/02_internal/01_data_structure.md「5-3. Queuesに入れる形」
import { z } from "zod";
import type { MailConnectionId, UserId } from "../shared/ids";
import { MailJob, type HostedJob } from "../shared/mail-job";
import { findAddress } from "./addresses";
import { findMailConnection } from "./mail-connections";
import { rawMailKey } from "./files";
import type { Db } from "./db";

/** Reconnects reuse the connection ID. Track changes in the same transaction
 * as the connection, without copying the forwarding address into receipts. */
export function installForwardingVersions(db: Db) {
  db.transaction(() => {
    db.run(`CREATE TABLE IF NOT EXISTS forwarding_versions (
      connection_id TEXT PRIMARY KEY REFERENCES mail_connections(id) ON DELETE CASCADE,
      version INTEGER NOT NULL
    )`);
    db.run(`CREATE TRIGGER IF NOT EXISTS rotate_forwarding_version
      AFTER UPDATE OF status, forward_address ON mail_connections
      WHEN (NEW.status='disconnected' AND OLD.status<>'disconnected')
        OR NEW.forward_address<>OLD.forward_address
      BEGIN
        INSERT INTO forwarding_versions(connection_id, version) VALUES (NEW.id, 1)
        ON CONFLICT(connection_id) DO UPDATE SET version=version+1;
      END`);
  });
}

/** An alias that has never been replaced starts at version zero. */
export function forwardingVersion(db: Db, id: MailConnectionId) {
  return (
    db.first(
      z.object({ version: z.number().int() }),
      "SELECT version FROM forwarding_versions WHERE connection_id=?",
      id,
    )?.version ?? 0
  );
}

export type Receipt = {
  job: MailJob;
  forwarding_version?: number;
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

export function saveReceipt(
  kv: SyncKvStorage,
  job: MailJob,
  now: number,
  version: number | undefined,
) {
  kv.put<Receipt>("job:" + job.mail_id, {
    job,
    ...(version === undefined ? {} : { forwarding_version: version }),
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
  const recipient = receiptRecipient(db, job, receipt.forwarding_version);
  return recipient === null ? null : { receipt, recipient };
}

/** Only local withdrawal is final. Directory failure and suspension are temporary. */
export function receiptRecipient(
  db: Db,
  job: MailJob,
  version: number | undefined,
) {
  const address = findAddress(db, job.address_id);
  if (!address || address.status === "deleted") return null;
  let recipient = address.address;
  if (job.connection_id) {
    const link = findMailConnection(db, job.connection_id);
    if (
      !link ||
      link.status === "disconnected" ||
      link.address_id !== address.id ||
      forwardingVersion(db, link.id) !== version
    )
      return null;
    recipient = link.forward_address;
  }
  return recipient;
}
