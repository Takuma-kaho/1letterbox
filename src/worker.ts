// The Worker's entry points. This is the only file allowed to import from every
// module, so it can wire the parts together and hand them to the entries.
// See docs/04_design/02_internal/00_internal_design.md「3-1. モジュールの分け方」
import { OPERATIONS } from "./ops/registry";
import { RateLimiter } from "./ops/rate-limiter";
import {
  executeOperation,
  type OperationCall,
  type OperationOutcome,
} from "./ops/run-operation";
import { systemClock } from "./shared/clock";
import { DataStore as StoreBase } from "./store/data-store";

export default {
  fetch(): Response {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

/**
 * The data store with the operations wired in. Calls sent by runOperation
 * arrive at `execute` and run through the common flow here.
 */
export class DataStore extends StoreBase {
  readonly #rateLimiter = new RateLimiter(systemClock);

  execute(call: OperationCall): Promise<OperationOutcome> {
    return executeOperation(
      {
        db: this.db,
        clock: systemClock,
        rateLimiter: this.#rateLimiter,
        operations: OPERATIONS,
      },
      call,
    );
  }
}
