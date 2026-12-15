// Schedule the earliest outstanding deadline, not a per-minute scan of all users.
// See docs/04_design/02_internal/03_processing_logic.md「9. 期限の処理」
import { PIPELINE_RETRIES } from "../../shared/config";
import { errorNameOf, logEvent } from "../../shared/logger";
import { z } from "zod";
import type { UserId } from "../../shared/ids";
import type { Db } from "../../store/db";
import { pruneAccessRoutes } from "../../store/access-routes";
import { deleteEndedSessions } from "../../store/sessions";
import type { FileStore } from "../../store/personal-files";
import { nextSweep, queueSweep, sweepFiles } from "../receive/receipt-cleanup";
import {
  delivery,
  receiptDeadline,
  receiptRecipient,
  RETRY_MS,
  type Receipt,
} from "../../store/receipts";
import { recordMailFailure } from "../receive/mail-failure";
import {
  deleteMailsPastRetention,
  runJobsInStore,
  type ScheduledDeps,
} from "./expiry";

const RECOVERY_MS = 60000;
const HOUR = 3600000,
  DAY = 24 * HOUR;
function boundary(now: number, step: number) {
  return now - (now % step) + step;
}
/** Read the deadlines again after each operation, including newly earlier ones. */
export function nextDeadline(db: Db, kv: SyncKvStorage, now: number) {
  const result = db.first(
    z.object({ due: z.number().nullable() }),
    `
 SELECT MIN(t) due FROM (
 SELECT MIN(expires_at) t FROM codes
 UNION ALL SELECT MIN(expires_at) FROM approval_requests WHERE status='pending'
 UNION ALL SELECT MIN(expires_at) FROM waits WHERE status='waiting_arrival'
 UNION ALL SELECT MIN(delete_at) FROM mails
 UNION ALL SELECT MIN(delete_at) FROM outgoing_mails WHERE status<>'waiting'
 )`,
  );
  // The personal database permits at most five terms in a compound SELECT.
  const session = db.first(
    z.object({ due: z.number().nullable() }),
    "SELECT MIN(expires_at) due FROM sessions",
  );
  let due = Math.min(
    session?.due ?? Infinity,
    result?.due ?? Infinity,
    nextSweep(kv),
    kv.get<number>("expiry-notice") ?? Infinity,
    kv.get<number>("routes_retry") ?? Infinity,
    kv.get<number>("daily") ?? boundary(now, DAY),
    kv.get<number>("hourly") ?? Infinity,
  );
  for (const [, r] of kv.list<Receipt>({ prefix: "job:" }))
    due = Math.min(due, r.retry_at, receiptDeadline(r.job));
  for (const [, g] of kv.list<{ expires: number }>({ prefix: "grant:" }))
    due = Math.min(due, g.expires);
  return Math.max(now + 1, due);
}

/** A late alarm must not expose expired mail through lists, exports or files. */
export async function ensureRetention(
  db: Db,
  files: ScheduledDeps["files"],
  now: number,
) {
  const due = () =>
    db.first(
      z.object({ expired: z.literal(1) }),
      `SELECT 1 expired FROM mails WHERE delete_at<=?
     UNION ALL SELECT 1 FROM outgoing_mails WHERE delete_at<=? AND status<>'waiting' LIMIT 1`,
      now,
      now,
    ) !== null;
  if (!due()) return true;
  await deleteMailsPastRetention({
    commit: (fn) => db.transaction(() => fn(db)),
    files,
    now,
  });
  return !due();
}

/** Set an earlier wakeup without overwriting one requested by concurrent work. */
export async function schedule(
  storage: DurableObjectStorage,
  db: Db,
  now: number,
) {
  await scheduleEarlier(storage, () => nextDeadline(db, storage.kv, now));
}

/** Recover from infrastructure failure without immediately spinning on overdue work. */
export function scheduleRecovery(storage: DurableObjectStorage, now: number) {
  return scheduleEarlier(storage, () => now + RECOVERY_MS);
}
async function scheduleEarlier(
  storage: DurableObjectStorage,
  deadline: () => number,
) {
  await storage.transaction(async (tx) => {
    const previous = await tx.getAlarm();
    const due = deadline();
    if (previous === null || due < previous) await tx.setAlarm(due);
  });
}

/** Prune stale grants and re-send only unfinished receipts. */
export async function hostedExpiry(
  env: Env,
  id: UserId,
  kv: SyncKvStorage,
  deps: ScheduledDeps & {
    suspended: boolean;
    files: Pick<FileStore, "list" | "delete">;
  },
) {
  const now = deps.clock.now();
  await retryReceipts(env, id, kv, deps, now);
  await sweepFiles(kv, deps.db, deps.files, id, now);
  const hourly = (kv.get<number>("hourly") ?? Infinity) <= now;
  const daily = (kv.get<number>("daily") ?? 0) <= now;
  if (!daily) deleteEndedSessions(deps.db, now);
  await runJobsInStore(deps, { hourly, daily });
  if (daily) kv.put("daily", boundary(now, DAY));
  if (hourly) kv.delete("hourly");
  if (!daily)
    await deleteMailsPastRetention({
      commit: (fn) => deps.db.transaction(() => fn(deps.db)),
      files: deps.files,
      now,
    });
  for (const [key, grant] of kv.list<{ expires: number }>({
    prefix: "grant:",
  })) {
    if (grant.expires <= now) kv.delete(key);
  }
  await pruneAccessRoutes(env, id, deps.db, kv, now, true);
}

async function retryReceipts(
  env: Env,
  id: UserId,
  kv: SyncKvStorage,
  deps: ScheduledDeps & { suspended: boolean },
  now: number,
) {
  // Re-read after each await so a completed stage cannot be resurrected.
  for (const [key] of [...kv.list<Receipt>({ prefix: "job:" })]) {
    const receipt = kv.get<Receipt>(key);
    if (!receipt) continue;
    const expired = receiptDeadline(receipt.job) <= now;
    if (!expired && receipt.retry_at > now) continue;
    const cancelled =
      receiptRecipient(deps.db, receipt.job, receipt.forwarding_version) ===
      null;
    if (cancelled || expired || receipt.attempts > PIPELINE_RETRIES) {
      if (!cancelled)
        recordMailFailure(deps, receipt.job.mail_id, "cleanup_pending");
      queueSweep(kv, receipt.job.mail_id, now);
      kv.delete(key);
      continue;
    }
    const { job, attempts } = receipt;
    // Release a stalled lease before sending. A new claim can start during send.
    delete receipt.lease;
    kv.put<Receipt>(key, { ...receipt, retry_at: now + RETRY_MS });
    if (deps.suspended) continue;
    try {
      await env.MAIL_QUEUE.send(delivery(id, job));
    } catch (error) {
      logEvent("mail_stage_failed", {
        stage: job.stage,
        error_name: errorNameOf(error),
      });
      const current = kv.get<Receipt>(key);
      if (current?.job.stage === job.stage && current.attempts === attempts)
        kv.put<Receipt>(key, { ...current, retry_at: now + RECOVERY_MS });
    }
  }
}
