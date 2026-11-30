// The stage handlers of the receiving pipeline, in order.
// See docs/04_design/02_internal/03_processing_logic.md「3. 受け取ったメールの処理」
import type { StageHandler, StageHandlers } from "./handle-queue-batch";

// TODO(#25): build the stages. Until then a mail stops after the entry: the
// raw mail is kept in the file store, but nothing is stored or shown to agents.
const notBuilt: StageHandler = () => Promise.resolve(null);

export const STAGES: StageHandlers = {
  verify: notBuilt,
  check: notBuilt,
  store: notBuilt,
  notify: notBuilt,
};
