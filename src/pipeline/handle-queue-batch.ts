// The queue entry: runs each received mail through its current stage, then
// puts it on the queue again for the next one. Stages are split so each run
// stays within the CPU time of one invocation.
// A failed stage is retried. After the last retry, the raw mail is kept, only
// the stage and the kind of error are logged, and Home warns about it (W10).
// See docs/04_design/02_internal/00_internal_design.md「6. 受け取ったメールの処理（骨組み）」 and
// docs/04_design/02_internal/03_processing_logic.md「3-6. 失敗したとき」
import { edition } from "../shared/tenant";
import { hostedStage } from "../ops/receive/hosted-jobs";
import { reportMailFailure } from "../ops/receive/mail-failure";
import { queueMailJob } from "../ops/receive/mail-jobs";
import type { MailStage } from "../shared/codes";
import { PIPELINE_RETRIES } from "../shared/config";
import { errorNameOf, logEvent } from "../shared/logger";
import { MailJob } from "../shared/mail-job";

/** Run one stage. Returns the job for the next stage, or null when the mail is done. */
export type StageHandler = (env: Env, job: MailJob) => Promise<MailJob | null>;
export type StageHandlers = Readonly<Record<MailStage, StageHandler>>;

export async function handleQueueBatch(
  batch: Pick<MessageBatch<unknown>, "messages">,
  env: Env,
  stages: StageHandlers,
): Promise<void> {
  for (const message of batch.messages)
    await handleMessage(message, env, stages);
}

async function handleMessage(
  message: Message<unknown>,
  env: Env,
  stages: StageHandlers,
): Promise<void> {
  if (edition(env) === "hosted") {
    try {
      await hostedStage(env, message.body, (scoped, job) =>
        stages[job.stage](scoped, job),
      );
      message.ack();
    } catch {
      // The durable receipt remains recoverable after queue retries run out.
      if (message.attempts <= PIPELINE_RETRIES) message.retry();
      else message.ack();
    }
    return;
  }
  const parsed = MailJob.safeParse(message.body);
  // Only this code puts jobs on the queue, so a wrong shape is a bug. Trying
  // again would not fix it.
  if (!parsed.success) {
    logEvent("mail_job_invalid");
    message.ack();
    return;
  }
  const job = parsed.data;
  try {
    const next = await stages[job.stage](env, job);
    if (next !== null) await queueMailJob(env, next);
    message.ack();
  } catch (error) {
    // The first delivery is attempt 1, so this allows that many retries.
    if (message.attempts <= PIPELINE_RETRIES) {
      message.retry();
      return;
    }
    logEvent("mail_stage_failed", {
      stage: job.stage,
      count: message.attempts,
      error_name: errorNameOf(error),
    });
    try {
      await reportMailFailure(env, job.mail_id);
    } catch (recordError) {
      // The mail is given up on either way; retrying would run the stage again.
      logEvent("mail_failure_unrecorded", {
        error_name: errorNameOf(recordError),
      });
    }
    message.ack();
  }
}
