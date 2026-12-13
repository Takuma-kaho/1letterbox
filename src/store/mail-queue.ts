// The queue that carries received mails from one stage to the next.
// See docs/04_design/02_internal/00_internal_design.md「6. 受け取ったメールの処理（骨組み）」
import type { MailJob } from "../shared/mail-job";

export async function sendMailJob(
  queue: Queue<MailJob>,
  job: MailJob,
): Promise<void> {
  await queue.send(job);
}
