// transfer_address and share_address: an agent asks to hand over one of its
// dedicated addresses, or to let another agent read its mail. Both are tier 2.
// The agent may name the other agent, but cannot see other agents, so the name
// is only shown to the user, who chooses the agent while approving.
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」 and
// docs/04_design/01_external/10_operation_list.md「2-1. アドレスと台帳」
import { z } from "zod";
import { AddressId, type AgentId } from "../../shared/ids";
import { RequestKey } from "../../shared/inputs";
import { isAddressOwner } from "../../store/addresses";
import type { Db } from "../../store/db";
import {
  isAddressTarget,
  isDedicatedLive,
  moveAddress,
  shareAddressWith,
} from "./manage-addresses";
import type {
  ApproverChoice,
  OperationContext,
  OperationDefinition,
} from "../core/operation";

const HandOverInput = z.strictObject({
  address_id: AddressId,
  to_agent_name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("The agent you would like it to go to. The user decides."),
  request_key: RequestKey,
});

/** The agent's input, with the agent the user chose once it is approved. */
type Input = z.output<typeof HandOverInput> & { to_agent_id?: AgentId };

function isOwnDedicated(ctx: OperationContext, input: Input): boolean {
  return (
    ctx.actor.type === "agent" &&
    isDedicatedLive(ctx.db, input.address_id) !== null &&
    isAddressOwner(ctx.db, ctx.actor.agent_id, input.address_id)
  );
}

function withChosenAgent(
  db: Db,
  input: Input,
  choice: ApproverChoice,
): Input | null {
  if (choice.to_agent_id === undefined) return null;
  if (!isAddressTarget(db, input.address_id, choice.to_agent_id)) return null;
  return { ...input, to_agent_id: choice.to_agent_id };
}

function chosenAgent(input: Input): AgentId {
  if (input.to_agent_id === undefined) {
    throw new Error("The user has not chosen the agent.");
  }
  return input.to_agent_id;
}

export const transferAddress: OperationDefinition<Input, never> = {
  name: "transfer_address",
  actors: ["agent"],
  approvable: true,
  recall: true,
  withApproverChoice: withChosenAgent,
  input: HandOverInput,
  writes: true,
  tier: () => 2,
  inScope: isOwnDedicated,
  run: (ctx, input) => moveAddress(ctx, input.address_id, chosenAgent(input)),
  storedResult: (result) => result,
};

export const shareAddress: OperationDefinition<Input, never> = {
  name: "share_address",
  actors: ["agent"],
  approvable: true,
  recall: true,
  withApproverChoice: withChosenAgent,
  input: HandOverInput,
  writes: true,
  tier: () => 2,
  inScope: isOwnDedicated,
  run: (ctx, input) =>
    shareAddressWith(ctx, input.address_id, chosenAgent(input)),
  storedResult: (result) => result,
};
