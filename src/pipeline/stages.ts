// The stage handlers of the receiving pipeline, in order.
// See docs/04_design/02_internal/03_processing_logic.md「3. 受け取ったメールの処理」
import { storeMail } from "../ops/store-mail";
import { verifyMail } from "../ops/verify-mail";
import type { StageHandler, StageHandlers } from "./handle-queue-batch";

// TODO(#25): build the check and notify stages. Until check exists, a mail
// stops after verify: the raw mail is kept in the file store, but nothing is
// stored or shown to agents.
const notBuilt: StageHandler = () => Promise.resolve(null);

export const STAGES: StageHandlers = {
  verify: (env, job) => verifyMail(env, job),
  check: notBuilt,
  store: (env, job) => storeMail(env, job),
  notify: notBuilt,
};
