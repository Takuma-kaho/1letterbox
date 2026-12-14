// The scheduled entry: the cron trigger in wrangler.jsonc calls it every
// minute.
// See docs/04_design/02_internal/03_processing_logic.md「9. 期限の処理」
import { runScheduledJobs } from "../../ops/core/expiry";
import { errorNameOf, logEvent } from "../../shared/logger";

export async function runScheduled(
  controller: Pick<ScheduledController, "scheduledTime">,
  env: Env,
): Promise<void> {
  try {
    await runScheduledJobs(env, controller.scheduledTime);
  } catch (error) {
    // Only the kind of error: its message may hold stored values.
    logEvent("scheduled_failed", { error_name: errorNameOf(error) });
    throw error;
  }
}
