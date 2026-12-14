// Moving a received mail to its next stage.
// See docs/04_design/02_internal/00_internal_design.md「6. 受け取ったメールの処理（骨組み）」
import type { MailJob } from "../../shared/mail-job";
import { sendMailJob } from "../../store/mail-queue";

export function queueMailJob(env: Env, job: MailJob): Promise<void> {
  return sendMailJob(env.MAIL_QUEUE, job);
}
