// A job's payload is read only from the owning store. Pending receipts
// are retried by the owner's alarm if the queue send is lost.
// See docs/04_design/02_internal/03_processing_logic.md「3. 受け取ったメールの処理」
import { HostedJob, type MailJob } from "../../shared/mail-job";
import { randomPart } from "../../shared/ids";
import { getDataStore, openPersonalStore } from "../../store/data-store";
import { activeAccount } from "../../store/directory";
import { delivery } from "../../store/receipts";

export async function hostedStage(
  env: Env,
  body: unknown,
  run: (scoped: Env, job: MailJob, lease: string) => Promise<MailJob | null>,
) {
  const parsed = HostedJob.safeParse(body);
  if (!parsed.success) return;
  const msg = parsed.data;
  if (!(await activeAccount(env, msg.user_id))) return;
  const scoped = await openPersonalStore(env, msg.user_id);
  if (!scoped) return;
  const store = getDataStore(scoped),
    lease = randomPart(24);
  const job = await store.claimStage(msg, lease);
  if (!job) return;
  try {
    const next = await run(scoped, job, lease);
    if ((await store.finishStage(msg, lease, next)) && next)
      await env.MAIL_QUEUE.send(delivery(msg.user_id, next));
  } catch (error) {
    await store.releaseStage(msg, lease);
    throw error;
  }
}
