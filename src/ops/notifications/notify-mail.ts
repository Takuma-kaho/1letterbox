// The notify stage: once a mail is stored, wake the get_code calls waiting
// for a code at its address. They look at the store themselves, so a mail
// without a code only makes them wait again for the time left.
// Notices for mail to a paused address (N08) are sent once an hour by the
// scheduled jobs, not here.
// See docs/04_design/02_internal/03_processing_logic.md「3-5. 通知（notify）」
import type { MailJob } from "../../shared/mail-job";
import { getDataStore } from "../../store/data-store";

/** Run the notify stage. The mail is done after it. */
export async function notifyMail(
  env: Env,
  job: MailJob,
  lease?: string,
): Promise<null> {
  await getDataStore(env).wakeAddress(job.address_id, job.mail_id, lease);
  return null;
}
