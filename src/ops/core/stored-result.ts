// Results kept for a repeated request_key or an ended wait, read back.
// They hold IDs and states only.
// See docs/04_design/01_external/06_data_exchange.md「3-8. 同じ呼び出しを2回しても安全にする」
import {
  ERROR_STATUSES,
  RESULT_STATUSES,
  type OpStatus,
} from "../../shared/codes";
import { WaitId } from "../../shared/ids";
import { isMessageId } from "../../shared/messages";
import type { OpResult } from "../../shared/types";

/** A stored result as it was kept. It was written by this code, so only its shape is checked. */
export function storedResultOf(value: unknown): OpResult<unknown> {
  if (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    "message_id" in value
  ) {
    const { status, message_id } = value;
    const data = "data" in value ? value.data : undefined;
    const requestId = WaitId.safeParse(
      "request_id" in value ? value.request_id : undefined,
    );
    if (isStatus(status) && isMessageId(message_id)) {
      return {
        status,
        message_id,
        ...(data === undefined ? {} : { data }),
        ...(requestId.success ? { request_id: requestId.data } : {}),
      };
    }
  }
  throw new Error("A stored result has an unknown shape.");
}

function isStatus(value: unknown): value is OpStatus {
  return [...RESULT_STATUSES, ...ERROR_STATUSES].some(
    (status) => status === value,
  );
}
