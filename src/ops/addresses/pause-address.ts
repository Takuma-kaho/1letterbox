// pause_address and resume_address: stop and restart receiving mail at a
// dedicated address. Mail that comes while paused is quarantined, so it is not
// given to agents unless the user releases it.
// An agent may resume an address it paused itself right away (tier 1). One the
// user paused needs the user's approval (tier 2).
// Pausing an address that is already paused keeps who paused it first, so an
// agent cannot take over a pause the user made and then resume it.
// See docs/04_design/01_external/10_operation_list.md「2-1. アドレスと台帳」 and
// docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」
import { planHold } from "../../store/plan-pauses";
import { z } from "zod";
import { SCREEN_API, type ParsedScreenInput } from "../../shared/screen-api";
import type { AddressId } from "../../shared/ids";
import {
  findAddress,
  isAddressOwner,
  pauseAddress as pauseRow,
  resumeAddress as resumeRow,
} from "../../store/addresses";
import {
  decideApproval,
  listPendingApprovals,
} from "../../store/approval-requests";
import { ENDED_RESULTS, endWaits } from "../approvals/approvals";
import type { OperationContext, OperationDefinition } from "../core/operation";

type Input = ParsedScreenInput<"pause_address">;

/**
 * A dedicated address that is not deleted and, for an agent, is its own.
 * Personal addresses and addresses of others look as if they do not exist.
 */
function isInScope(ctx: OperationContext, input: Input): boolean {
  const address = findAddress(ctx.db, input.address_id);
  if (
    address === null ||
    address.kind !== "dedicated" ||
    address.status === "deleted"
  )
    return false;
  return (
    ctx.actor.type === "user" ||
    isAddressOwner(ctx.db, ctx.actor.agent_id, address.id)
  );
}

export const pauseAddress: OperationDefinition<Input, never> = {
  name: "pause_address",
  actors: ["agent", "user"],
  input: SCREEN_API.pause_address.input,
  writes: true,
  tier: () => 1,
  inScope: isInScope,
  run(ctx, input) {
    pauseRow(ctx.db, input.address_id, ctx.actor.type, ctx.now);
    return { status: "ok", message_id: "A23" };
  },
  storedResult: (result) => result,
};

export const resumeAddress: OperationDefinition<Input, never> = {
  name: "resume_address",
  actors: ["agent", "user"],
  approvable: true,
  recall: true,
  input: SCREEN_API.resume_address.input,
  writes: true,
  // Tier 2 only for an address in scope, so the answer for another agent's
  // address is not_found, not not_available.
  tier: (ctx, input) =>
    isInScope(ctx, input) &&
    findAddress(ctx.db, input.address_id)?.paused_by === "user"
      ? 2
      : 1,
  inScope: isInScope,
  run(ctx, input) {
    if (planHold(ctx, input.address_id).plan_hold)
      return { status: "not_found", message_id: "A07" };
    resumeRow(ctx.db, input.address_id);
    cancelResumeApprovals(ctx, input.address_id);
    return { status: "ok", message_id: "A23" };
  },
  storedResult: (result) => result,
};

/**
 * Once an address is resumed, pending requests to resume it have nothing left
 * to do. Cancel them, so an old request cannot lift a later pause.
 */
function cancelResumeApprovals(
  ctx: OperationContext,
  addressId: AddressId,
): void {
  const named = z.object({ address_id: z.string() });
  for (const approval of listPendingApprovals(ctx.db, ctx.now)) {
    if (approval.operation !== "resume_address") continue;
    const fields = named.safeParse(approval.operation_input);
    if (!fields.success || fields.data.address_id !== addressId) continue;
    if (decideApproval(ctx.db, approval.id, "cancelled", ctx.now)) {
      endWaits(ctx, approval, "cancelled", ENDED_RESULTS.cancelled);
    }
  }
}
