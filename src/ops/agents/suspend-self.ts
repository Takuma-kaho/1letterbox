// suspend_self: an agent stops its own connection, for example when it thinks
// it is being manipulated. After this, every call gets `suspended` until the
// user resumes it on the screen.
// See docs/04_design/01_external/10_operation_list.md「2-3. 権限と設定」
import { z } from "zod";
import { suspendAgent } from "../../store/agents";
import type { OperationDefinition } from "../core/operation";
import { RequestKey } from "../core/inputs";

const Input = z.strictObject({ request_key: RequestKey });

export const suspendSelf: OperationDefinition<z.infer<typeof Input>, never> = {
  name: "suspend_self",
  actors: ["agent"],
  input: Input,
  writes: true,
  tier: () => 1,
  // It only touches the caller's own connection.
  inScope: () => true,
  run(ctx) {
    if (ctx.actor.type === "agent") {
      suspendAgent(ctx.db, ctx.actor.agent_id, "self");
      ctx.notify({
        kind: "agent_suspended",
        agent_id: ctx.actor.agent_id,
        reason: "self",
      });
    }
    // The tool's output is only its status (data exchange 3-1), so no data.
    return { status: "ok", message_id: "A21" };
  },
  storedResult: (result) => result,
};
