// get_my_permissions: return the calling agent's own read and send permissions
// so it knows what it may read, which services need code confirmation, which
// addresses it can send from, and its current send rules and limits.
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」 and
// docs/04_design/01_external/10_operation_list.md「2-3. 権限と設定」
import type { AttachmentMode } from "../../shared/codes";
import { listAttachmentRules } from "../../store/attachment-rules";
import { z } from "zod";
import type {
  AuthMailMode,
  ConfirmMode,
  LinkMode,
  MailKind,
  SendAttachmentMode,
  ViewRuleOrigin,
} from "../../shared/codes";
import type {
  AddressId,
  SendRuleId,
  ServiceId,
  ViewRuleId,
} from "../../shared/ids";
import { findAddress } from "../../store/addresses";
import { findAgent } from "../../store/agents";
import { listConfirmSettingsForAgent } from "../../store/confirm-settings";
import {
  listPersonalSendersForAgent,
  type AllowedPersonalSender,
} from "../../store/personal-senders";
import { listSendRules } from "../../store/send-rules";
import { findService } from "../../store/services";
import { listViewRulesByAgent } from "../../store/view-rules";
import type { OperationDefinition } from "../core/operation";

const GetMyPermissionsInput = z.strictObject({});

type AgentViewRule = {
  rule_id: ViewRuleId;
  address_id: AddressId | null;
  address: string | null;
  sender: string | null;
  service_id: ServiceId | null;
  service: string | null;
  mail_kind: MailKind | null;
  origin: ViewRuleOrigin;
};

type AgentConfirmSetting = {
  service_id: ServiceId;
  service: string;
  mode: ConfirmMode;
};

type AgentDedicatedSendRule = {
  rule_id: SendRuleId;
  recipient: string;
};

type AgentPersonalSendRule = {
  rule_id: SendRuleId;
  address_id: AddressId | null;
  recipient: string;
};

export type GetMyPermissionsOutput = {
  permissions: {
    view_rules: AgentViewRule[];
    auth_mails: AuthMailMode;
    confirm_settings: AgentConfirmSetting[];
    /** Senders with a rule. Files from other senders are asked for. */
    attachment_rules: { sender: string; mode: AttachmentMode }[];
    links: LinkMode;
    personal_senders: AllowedPersonalSender[];
    send_rules: {
      dedicated: AgentDedicatedSendRule[];
      personal: AgentPersonalSendRule[];
    };
    daily_send_limit: number;
    send_attachment: SendAttachmentMode;
  };
};

export const getMyPermissions: OperationDefinition<
  z.output<typeof GetMyPermissionsInput>,
  GetMyPermissionsOutput
> = {
  name: "get_my_permissions",
  actors: ["agent"],
  input: GetMyPermissionsInput,
  async prepare(_config, _raw, db, actor) {
    if (db?.mail && actor?.type === "agent")
      await db.mail.rules.prepareList(db, actor.agent_id);
  },
  writes: false,
  tier: () => 1,
  inScope(ctx) {
    return (
      ctx.actor.type === "agent" &&
      findAgent(ctx.db, ctx.actor.agent_id) !== null
    );
  },
  run(ctx) {
    if (ctx.actor.type !== "agent") {
      return { status: "not_available", message_id: "A18" };
    }
    const agent = findAgent(ctx.db, ctx.actor.agent_id);
    if (agent === null) return { status: "not_found", message_id: "A07" };

    const viewRules: AgentViewRule[] = listViewRulesByAgent(
      ctx.db,
      agent.id,
    ).map((rule) => ({
      rule_id: rule.id,
      address_id: rule.address_id,
      address:
        rule.address_id === null
          ? null
          : (findAddress(ctx.db, rule.address_id)?.address ?? null),
      sender: rule.sender,
      service_id: rule.service_id,
      service:
        rule.service_id === null
          ? null
          : (findService(ctx.db, rule.service_id)?.name ?? null),
      mail_kind: rule.mail_kind,
      origin: rule.origin,
    }));

    const dedicatedSendRules: AgentDedicatedSendRule[] = listSendRules(
      ctx.db,
      agent.id,
      "dedicated",
    ).map((rule) => ({
      rule_id: rule.id,
      recipient: rule.recipient,
    }));

    const personalSendRules: AgentPersonalSendRule[] = listSendRules(
      ctx.db,
      agent.id,
      "personal",
    ).map((rule) => ({
      rule_id: rule.id,
      address_id: rule.address_id,
      recipient: rule.recipient,
    }));

    return {
      status: "ok",
      data: {
        permissions: {
          view_rules: viewRules,
          auth_mails: agent.auth_mails,
          confirm_settings: listConfirmSettingsForAgent(ctx.db, agent.id),
          attachment_rules: listAttachmentRules(ctx.db, agent.id).map(
            (rule) => ({ sender: rule.sender, mode: rule.mode }),
          ),
          links: agent.links,
          personal_senders: listPersonalSendersForAgent(ctx.db, agent.id),
          send_rules: {
            dedicated: dedicatedSendRules,
            personal: personalSendRules,
          },
          daily_send_limit: agent.daily_send_limit,
          send_attachment: agent.send_attachment,
        },
      },
      message_id: "A23",
    };
  },
};
