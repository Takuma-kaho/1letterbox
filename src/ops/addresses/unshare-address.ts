// unshare_address: stop sharing a dedicated address. If the caller owns the
// address, all shared read rules on that address are removed. If the caller
// only has a shared read rule on it, only the caller's own shared rule is
// removed. Personal addresses and addresses outside the agent's reach return
// not_found.
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」 and
// docs/04_design/01_external/10_operation_list.md「2-1. アドレスと台帳」
import { z } from "zod";
import { AddressId } from "../../shared/ids";
import { RequestKey } from "../../shared/inputs";
import { findAddress, isAddressOwner } from "../../store/addresses";
import {
  deleteSharedViewRules,
  hasSharedViewRule,
} from "../../store/view-rules";
import type { OperationDefinition } from "../core/operation";

const UnshareAddressInput = z.strictObject({
  address_id: AddressId,
  request_key: RequestKey,
});

type Input = z.output<typeof UnshareAddressInput>;

export const unshareAddress: OperationDefinition<Input, never> = {
  name: "unshare_address",
  actors: ["agent"],
  input: UnshareAddressInput,
  writes: true,
  tier: () => 1,
  inScope(ctx, input) {
    if (ctx.actor.type !== "agent") return false;
    const address = findAddress(ctx.db, input.address_id);
    if (
      address === null ||
      address.kind !== "dedicated" ||
      address.status === "deleted"
    ) {
      return false;
    }
    return (
      isAddressOwner(ctx.db, ctx.actor.agent_id, address.id) ||
      hasSharedViewRule(ctx.db, ctx.actor.agent_id, address.id)
    );
  },
  run(ctx, input) {
    if (ctx.actor.type !== "agent") {
      return { status: "not_available", message_id: "A18" };
    }
    if (isAddressOwner(ctx.db, ctx.actor.agent_id, input.address_id)) {
      deleteSharedViewRules(ctx.db, input.address_id);
    } else {
      deleteSharedViewRules(ctx.db, input.address_id, ctx.actor.agent_id);
    }
    return { status: "ok", message_id: "A23" };
  },
  storedResult: (result) => result,
};
