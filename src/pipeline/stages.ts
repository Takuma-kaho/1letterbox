// The stage handlers of the receiving pipeline, in order.
// See docs/04_design/02_internal/03_processing_logic.md「3. 受け取ったメールの処理」
import { checkMail } from "../ops/check-mail";
import { storeMail } from "../ops/store-mail";
import { verifyMail } from "../ops/verify-mail";
import type { StageHandler, StageHandlers } from "./handle-queue-batch";

// TODO(#25): build the notify stage, which wakes waiting get_code calls
// (stage 4). Until then a mail stops after it is stored.
const notBuilt: StageHandler = () => Promise.resolve(null);

export const STAGES: StageHandlers = {
  verify: (env, job) => verifyMail(env, job),
  check: (env, job) => checkMail(env, job),
  store: (env, job) => storeMail(env, job),
  notify: notBuilt,
};
