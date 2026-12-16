// The scheduled jobs: ending what passed its limit, and deleting what passed
// its keep period. They run without a caller, outside runOperation.
// See docs/04_design/02_internal/03_processing_logic.md「9. 期限の処理」
import type { GitHubUpdater } from "../../external/github-update";
import { advanceUpdate, readUpdateRun } from "../settings/update";
import type { LatestRelease } from "../../external/github";
import {
  AGENT_INACTIVE_MS,
  AUDIT_LOG_RETENTION_MS,
  REQUEST_KEY_TTL_MS,
} from "../../shared/config";
import type { Clock } from "../../shared/clock";
import { AuditLogId, newId } from "../../shared/ids";
import { errorNameOf, logEvent } from "../../shared/logger";
import type { Notice, Notifier } from "../../shared/notice";
import type { OpResult, WakeKey, Waiter } from "../../shared/types";
import { saveLatestRelease } from "../../store/app-state";
import {
  ApprovalRow,
  listOverdueApprovals,
} from "../../store/approval-requests";
import { listInactiveAgents, suspendAgent } from "../../store/agents";
import { deleteAuditLogsBefore, insertAuditLog } from "../../store/audit-logs";
import { deleteExpiredCodes } from "../../store/codes";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import { deleteFiles } from "../../store/files";
import {
  countMailsToAgentPausedAddresses,
  deleteMails,
  listMailsDueForDeletion,
} from "../../store/mails";
import {
  deleteOutgoingMails,
  listOutgoingMailsDueForDeletion,
} from "../../store/outgoing-mails";
import { deleteRequestKeysBefore } from "../../store/request-keys";
import { deleteEndedSessions } from "../../store/sessions";
import { endWait, listOverdueArrivalWaits } from "../../store/waits";
import {
  endWaits,
  expireApproval,
  type ExpiryContext,
} from "../approvals/approvals";

/** The hour (UTC) the daily jobs run at. */
const DAILY_HOUR_UTC = 0;

/** Which jobs a run does, besides the every-minute ones. */
export type ScheduledJobs = { hourly: boolean; daily: boolean };

/**
 * One trigger runs every minute, and the daily jobs ride on the run at the
 * set hour. One trigger instead of one per interval, because a free account
 * has few triggers.
 */
export function jobsAt(scheduledTime: number): ScheduledJobs {
  const at = new Date(scheduledTime);
  const onTheHour = at.getUTCMinutes() === 0;
  return {
    hourly: onTheHour,
    daily: onTheHour && at.getUTCHours() === DAILY_HOUR_UTC,
  };
}

/** Run the jobs due at this trigger, inside the data store. */
export async function runScheduledJobs(
  env: Env,
  scheduledTime: number,
): Promise<void> {
  await getDataStore(env).runScheduledJobs(jobsAt(scheduledTime));
}

export type ScheduledDeps = {
  db: Db;
  files: Pick<R2Bucket, "delete">;
  clock: Clock;
  waiter: Pick<Waiter, "wake">;
  notifier?: Notifier;
  /** Daily upstream release check (I07). Omitted in tests that do not test it. */
  checkLatestRelease?: () => Promise<LatestRelease | null>;
  /** Following a running one-click update. Omitted where updates are off. */
  updates?: { encryption_key: string; updater: GitHubUpdater };
};

/** The jobs, run in the data store. Woken calls are woken after the write is kept. */
export async function runJobsInStore(
  deps: ScheduledDeps,
  jobs: ScheduledJobs,
): Promise<void> {
  const now = deps.clock.now();
  // Wakes and notices go out after each transaction is kept.
  const commit = (fn: (ctx: ExpiryContext) => void): void => {
    const wakes: WakeKey[] = [];
    const notices: Notice[] = [];
    deps.db.transaction(() => {
      fn({
        db: deps.db,
        now,
        wake: (key) => wakes.push(key),
        notify: (notice) => notices.push(notice),
      });
    });
    for (const key of wakes) deps.waiter.wake(key);
    if (notices.length > 0) void deps.notifier?.send(notices);
  };
  commit(expireEveryMinute);
  // An update the user started is followed every minute, so its failure is
  // told even when the screen is closed.
  if (deps.updates !== undefined) {
    const info = await readUpdateRun(
      deps.db,
      deps.updates.encryption_key,
      deps.updates.updater,
    );
    commit((ctx) => {
      advanceUpdate(ctx, info);
    });
  }
  if (jobs.hourly) commit(notifyQuarantineEveryHour);
  if (!jobs.daily) return;
  commit(cleanUpEveryDay);
  await deleteMailsPastRetention({
    commit: (fn) => deps.db.transaction(() => fn(deps.db)),
    files: deps.files,
    now,
  });
  if (deps.checkLatestRelease !== undefined) {
    try {
      const latest = await deps.checkLatestRelease();
      if (latest !== null) {
        deps.db.transaction(() => {
          saveLatestRelease(deps.db, latest, now);
        });
      }
    } catch (error) {
      logEvent("update_check_failed", { error_name: errorNameOf(error) });
    }
  }
}

/** Mails deleted per batch, so one batch stays small. */
export const DELETE_BATCH_SIZE = 100;
/** Batches per daily run. What is left goes in the next run. */
export const DELETE_BATCHES_PER_RUN = 20;

/** What a get_code call waiting for a code gets when nothing arrived in time. */
const NOT_ARRIVED: OpResult<never> = {
  status: "not_arrived",
  message_id: "A03",
};

/**
 * Every minute: delete codes past their limit, and end approval requests
 * (with their waits and outgoing mails) and waits for a code past theirs.
 * Calls still waiting are woken, so they answer at once. Runs inside the
 * transaction.
 */
export function expireEveryMinute(ctx: ExpiryContext): void {
  deleteExpiredCodes(ctx.db, ctx.now);
  for (const approval of listOverdueApprovals(ctx.db, ctx.now))
    expireApproval(ctx, approval);
  // Listed and ended in one transaction, so each one is still waiting.
  for (const wait of listOverdueArrivalWaits(ctx.db, ctx.now)) {
    endWait(ctx.db, wait.id, "not_arrived", NOT_ARRIVED);
    ctx.wake(`wait:${wait.id}`);
  }
}

/**
 * Every day, the parts in the database: delete old logs, ended logins and
 * old request_key results, and suspend agents left unused. Runs inside the
 * transaction.
 */
export function cleanUpEveryDay(ctx: ExpiryContext): void {
  const { db, now } = ctx;
  // A process interruption can bypass afterCommit. Never retry delivery.
  // Keep a live approval or a recently started dispatch untouched.
  const cutoff = ctx.now - 10 * 60000;
  ctx.db.run(
    `UPDATE outgoing_mails SET status='failed' WHERE status='waiting' AND created_at<=?
    AND NOT EXISTS(SELECT 1 FROM approval_requests a WHERE a.kind='send' AND a.target_id=outgoing_mails.id
      AND (a.status='pending' OR a.decided_at>?))`,
    cutoff,
    cutoff,
  );
  for (const row of ctx.db.all(
    ApprovalRow,
    `SELECT a.* FROM approval_requests a
    WHERE a.kind='send' AND a.status='approved' AND a.decided_at<=?
    AND a.id IN (SELECT approval_id FROM waits WHERE status='waiting_approval')`,
    cutoff,
  ))
    endWaits(ctx, row, "done", { status: "send_failed", message_id: "A35" });
  deleteAuditLogsBefore(db, now - AUDIT_LOG_RETENTION_MS);
  deleteEndedSessions(db, now);
  deleteRequestKeysBefore(db, now - REQUEST_KEY_TTL_MS);
  // Only active agents are listed, so each one changes.
  for (const agent of listInactiveAgents(db, now - AGENT_INACTIVE_MS)) {
    suspendAgent(db, agent.id, "inactive");
    insertAuditLog(db, {
      id: newId(AuditLogId),
      at: now,
      actor: "system",
      agent_id: agent.id,
      action: "agent_suspended",
      operation: null,
      result: "inactive",
      target_id: agent.id,
    });
    ctx.notify({
      kind: "agent_suspended",
      agent_id: agent.id,
      reason: "inactive",
    });
  }
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Every hour: for each agent, how many mails came in the last full hour to
 * addresses it paused itself (N08). Mail to addresses the user paused is not
 * told, so an agent cannot hide mail such as sign-in alerts by pausing.
 * Runs inside the transaction.
 */
export function notifyQuarantineEveryHour(ctx: ExpiryContext): void {
  const hourEnd = ctx.now - (ctx.now % HOUR_MS);
  for (const row of countMailsToAgentPausedAddresses(
    ctx.db,
    hourEnd - HOUR_MS,
    hourEnd,
  ))
    ctx.notify({
      kind: "quarantine",
      agent_id: row.agent_id,
      count: row.count,
    });
}

export type MailCleanupDeps = {
  /** Run a transaction on the database. */
  commit<T>(fn: (db: Db) => T): T;
  files: Pick<R2Bucket, "delete">;
  now: number;
};

/**
 * Mails past the keep period: received and sent, with their files in R2.
 * Files go first and rows after, so a failure leaves the rows to try again
 * the next day, never files nobody points to. Returns how many mails were
 * deleted. Runs every day, and when the user shortens the keep period.
 */
export async function deleteMailsPastRetention(
  deps: MailCleanupDeps,
): Promise<number> {
  let deleted = 0;
  for (let batch = 0; batch < DELETE_BATCHES_PER_RUN; batch++) {
    const { received, sent } = deps.commit((db) => ({
      received: listMailsDueForDeletion(db, deps.now, DELETE_BATCH_SIZE),
      sent: listOutgoingMailsDueForDeletion(db, deps.now, DELETE_BATCH_SIZE),
    }));
    if (received.length === 0 && sent.length === 0) break;
    await deleteFiles(deps.files, [
      ...received.flatMap((mail) => mail.file_keys),
      ...sent.flatMap((mail) => mail.file_keys),
    ]);
    deps.commit((db) => {
      deleteMails(
        db,
        received.map((mail) => mail.id),
      );
      deleteOutgoingMails(
        db,
        sent.map((mail) => mail.id),
      );
    });
    deleted += received.length + sent.length;
  }
  return deleted;
}
