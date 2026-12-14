// Letting an agent send from a personal address (C11), and widening whom it
// may send to from there without approval (C12). Both are the user's alone
// (tier 3): mail from a personal address goes out in the user's own name.
// Stopping goes through change_agent_permission.
// See docs/04_design/02_internal/04_screen_detail.md「3-7. S03 エージェント（大きめポップアップ）」 and
// docs/04_design/01_external/04_crud.md「2-3. 権限と設定」
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import {
  PersonalSenderId,
  SendRuleId,
  newId,
  type AddressId,
  type AgentId,
} from "../../shared/ids";
import { findAddress } from "../../store/addresses";
import { findAgent } from "../../store/agents";
import type { Db } from "../../store/db";
import { findMailConnectionByAddress } from "../../store/mail-connections";
import {
  hasPersonalSender,
  insertPersonalSender,
} from "../../store/personal-senders";
import { insertSendRule } from "../../store/send-rules";
import { recordUserSetting } from "../agents/manage-agents";
import type { OperationDefinition } from "../core/operation";

function isLiveAgent(db: Db, agentId: AgentId): boolean {
  const agent = findAgent(db, agentId);
  return agent !== null && agent.status !== "revoked";
}

/** A personal address whose mail is still connected. */
function isConnectedPersonal(db: Db, addressId: AddressId): boolean {
  const address = findAddress(db, addressId);
  if (
    address === null ||
    address.kind !== "personal" ||
    address.status === "deleted"
  )
    return false;
  const connection = findMailConnectionByAddress(db, addressId);
  return connection !== null && connection.status !== "disconnected";
}

export const allowPersonalSender: OperationDefinition<
  ParsedScreenInput<"allow_personal_sender">,
  never
> = {
  name: "allow_personal_sender",
  actors: ["user"],
  input: SCREEN_API.allow_personal_sender.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    isLiveAgent(ctx.db, input.agent_id) &&
    isConnectedPersonal(ctx.db, input.address_id),
  run(ctx, input) {
    if (hasPersonalSender(ctx.db, input.agent_id, input.address_id))
      return { status: "ok", message_id: "I05" };
    insertPersonalSender(ctx.db, {
      id: newId(PersonalSenderId),
      agent_id: input.agent_id,
      address_id: input.address_id,
      allowed_at: ctx.now,
    });
    recordUserSetting(ctx, input.agent_id, "personal_sender_allowed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const addPersonalSendRule: OperationDefinition<
  ParsedScreenInput<"add_personal_send_rule">,
  ScreenOutput<"add_personal_send_rule">
> = {
  name: "add_personal_send_rule",
  actors: ["user"],
  input: SCREEN_API.add_personal_send_rule.input,
  writes: true,
  tier: () => 3,
  // A range only means something for an address the agent may send from.
  inScope: (ctx, input) =>
    isLiveAgent(ctx.db, input.agent_id) &&
    hasPersonalSender(ctx.db, input.agent_id, input.address_id),
  run(ctx, input) {
    const ruleId = newId(SendRuleId);
    insertSendRule(ctx.db, {
      id: ruleId,
      agent_id: input.agent_id,
      scope: "personal",
      address_id: input.address_id,
      recipient: input.recipient,
      created_at: ctx.now,
    });
    recordUserSetting(ctx, input.agent_id, "personal_send_rule_added");
    return { status: "ok", data: { rule_id: ruleId }, message_id: "I05" };
  },
  storedResult: (result) => result,
};
