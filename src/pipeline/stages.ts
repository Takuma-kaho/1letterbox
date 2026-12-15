// The stage handlers of the receiving pipeline, in order.
// See docs/04_design/02_internal/03_processing_logic.md「3. 受け取ったメールの処理」
import { notifyMail } from "../ops/notifications/notify-mail";
import { storeMail } from "../ops/receive/store-mail";
import { verifyMail } from "../ops/receive/verify-mail";
import type { StageHandlers } from "./handle-queue-batch";

export const STAGES: StageHandlers = {
  verify: (env, job, lease) => verifyMail(env, job, undefined, lease),
  store: storeMail,
  notify: notifyMail,
};
