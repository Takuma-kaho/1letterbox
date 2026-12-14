// change_permission: lets an agent narrow its own permissions immediately
// (tier 1) or ask the user to widen them (tier 2). Adding personal_sender or
// personal send_rules stays human-only (tier 3, not_available), because the
// server — never the agent — decides the tier.
// See docs/04_design/01_external/06_data_exchange.md「3-9. 権限を変える（`change_permission`）」 and
// docs/04_design/01_external/10_operation_list.md「2-3. 権限と設定」
import { z } from "zod";
import {
  AUTH_MAIL_MODES,
  CONFIRM_MODES,
  LINK_MODES,
  MAIL_KINDS,
  ATTACHMENT_MODES,
  SEND_ATTACHMENT_MODES,
  SEND_RULE_SCOPES,
} from "../../shared/codes";
import {
  DAILY_SEND_LIMIT_MAX,
  DAILY_SEND_LIMIT_MIN,
} from "../../shared/config";
import {
  AddressId,
  SendRuleId,
  ServiceId,
  ViewRuleId,
  newId,
} from "../../shared/ids";
import { RequestKey } from "../../shared/inputs";
import {
  AttachmentSender,
  NormalisedSender,
  SendRuleRecipient,
} from "../../shared/screen-api";
import { findAddress, isAddressOwner } from "../../store/addresses";
import {
  findAgent,
  setAgentAuthMails,
  setAgentDailySendLimit,
  setAgentLinks,
  setAgentSendAttachment,
} from "../../store/agents";
import {
  confirmModeOf,
  hasConfirmSetting,
  upsertConfirmSetting,
} from "../../store/confirm-settings";
import {
  findAttachmentRuleFor,
  upsertAttachmentRule,
} from "../../store/attachment-rules";
import { agentUsesService } from "../../store/ledger-entries";
import {
  stopPersonalSender,
  hasPersonalSender,
} from "../../store/personal-senders";
import {
  deleteSendRule,
  findSendRule,
  insertSendRule,
} from "../../store/send-rules";
import {
  deleteViewRule,
  findViewRule,
  hasViewRuleNaming,
  insertViewRule,
} from "../../store/view-rules";
import type { OperationDefinition } from "../core/operation";

const CHANGE_PERMISSION_ITEMS = [
  "view_rule",
  "send_rule",
  "personal_sender",
  "links",
  "auth_mails",
  "daily_send_limit",
  "send_attachment",
  "confirm",
  "attachment",
] as const;

const RemoveViewRuleValue = z.strictObject({ rule_id: ViewRuleId });
const AddViewRuleValue = z
  .strictObject({
    address_id: AddressId.optional(),
    sender: NormalisedSender.optional(),
    service_id: ServiceId.optional(),
    mail_kind: z.enum(MAIL_KINDS).optional(),
  })
  .refine(
    (v) =>
      v.address_id !== undefined ||
      v.sender !== undefined ||
      v.service_id !== undefined ||
      v.mail_kind !== undefined,
    { message: "At least one view rule condition is required." },
  );

const RemoveSendRuleValue = z.strictObject({ rule_id: SendRuleId });
const AddSendRuleValue = z
  .strictObject({
    scope: z.enum(SEND_RULE_SCOPES).default("dedicated"),
    address_id: AddressId.optional(),
    recipient: SendRuleRecipient,
  })
  .refine((v) => v.scope !== "dedicated" || v.address_id === undefined, {
    message: "Dedicated send rules do not take address_id.",
  });

const PersonalSenderValue = z.strictObject({ address_id: AddressId });
const LinksValue = z.strictObject({ mode: z.enum(LINK_MODES) });
const AuthMailsValue = z.strictObject({ mode: z.enum(AUTH_MAIL_MODES) });
const DailySendLimitValue = z.strictObject({
  limit: z.number().int().min(DAILY_SEND_LIMIT_MIN).max(DAILY_SEND_LIMIT_MAX),
});
const SendAttachmentValue = z.strictObject({
  mode: z.enum(SEND_ATTACHMENT_MODES),
});
const ConfirmValue = z.strictObject({
  service_id: ServiceId,
  mode: z.enum(CONFIRM_MODES),
});
const AttachmentValue = z.strictObject({
  sender: AttachmentSender,
  mode: z.enum(ATTACHMENT_MODES),
});

/** How much each received-file mode gives: a higher one is looser. */
const ATTACHMENT_MODE_RANK = { withhold: 0, ask: 1, provide: 2 } as const;

type ParsedChangePermission =
  | {
      item: "view_rule";
      action: "remove";
      value: z.output<typeof RemoveViewRuleValue>;
      request_key: string;
    }
  | {
      item: "view_rule";
      action: "add";
      value: z.output<typeof AddViewRuleValue>;
      request_key: string;
    }
  | {
      item: "send_rule";
      action: "remove";
      value: z.output<typeof RemoveSendRuleValue>;
      request_key: string;
    }
  | {
      item: "send_rule";
      action: "add";
      value: z.output<typeof AddSendRuleValue>;
      request_key: string;
    }
  | {
      item: "personal_sender";
      action: "remove";
      value: z.output<typeof PersonalSenderValue>;
      request_key: string;
    }
  | {
      item: "personal_sender";
      action: "add";
      value: z.output<typeof PersonalSenderValue>;
      request_key: string;
    }
  | {
      item: "links";
      action: "set";
      value: z.output<typeof LinksValue>;
      request_key: string;
    }
  | {
      item: "auth_mails";
      action: "set";
      value: z.output<typeof AuthMailsValue>;
      request_key: string;
    }
  | {
      item: "daily_send_limit";
      action: "set";
      value: z.output<typeof DailySendLimitValue>;
      request_key: string;
    }
  | {
      item: "send_attachment";
      action: "set";
      value: z.output<typeof SendAttachmentValue>;
      request_key: string;
    }
  | {
      item: "confirm";
      action: "set";
      value: z.output<typeof ConfirmValue>;
      request_key: string;
    }
  | {
      item: "attachment";
      action: "set";
      value: z.output<typeof AttachmentValue>;
      request_key: string;
    };

function withParsedValue<
  K extends ParsedChangePermission["item"],
  A extends ParsedChangePermission["action"],
  S extends z.ZodType,
>(
  raw: { value: Record<string, unknown>; request_key: string },
  item: K,
  action: A,
  schema: S,
  ctx: z.RefinementCtx,
): { item: K; action: A; value: z.output<S>; request_key: string } | never {
  const parsed = schema.safeParse(raw.value);
  if (parsed.success) {
    return { item, action, value: parsed.data, request_key: raw.request_key };
  }
  for (const issue of parsed.error.issues) {
    ctx.addIssue({
      code: "custom",
      path: ["value", ...issue.path],
      message: issue.message,
    });
  }
  return z.NEVER;
}

function rejectAction(ctx: z.RefinementCtx): never {
  ctx.addIssue({
    code: "custom",
    path: ["action"],
    message: "This action is not valid for the selected item.",
  });
  return z.NEVER;
}

const ChangePermissionInput = z
  .strictObject({
    item: z.enum(CHANGE_PERMISSION_ITEMS),
    action: z.enum(["remove", "add", "set"]),
    value: z
      .record(z.string(), z.unknown())
      .describe(
        "Depends on item/action: view_rule add -> { address_id?, sender?, service_id?, mail_kind? }; view_rule or send_rule remove -> { rule_id }; send_rule add (dedicated only) -> { scope?: 'dedicated', recipient }; personal_sender remove -> { address_id }; links -> { mode: 'verified_only' | 'all' }; auth_mails -> { mode: 'hidden' | 'shown' }; daily_send_limit -> { limit: 1..500 }; send_attachment -> { mode: 'always' | 'within_range' }; confirm -> { service_id, mode: 'always' | 'none' }; attachment -> { sender: email or '@domain', mode: 'withhold' | 'ask' | 'provide' }.",
      ),
    request_key: RequestKey,
  })
  .transform((raw, ctx): ParsedChangePermission => {
    switch (raw.item) {
      case "view_rule":
        if (raw.action === "remove") {
          return withParsedValue(
            raw,
            "view_rule",
            "remove",
            RemoveViewRuleValue,
            ctx,
          );
        }
        if (raw.action === "add") {
          return withParsedValue(
            raw,
            "view_rule",
            "add",
            AddViewRuleValue,
            ctx,
          );
        }
        return rejectAction(ctx);
      case "send_rule":
        if (raw.action === "remove") {
          return withParsedValue(
            raw,
            "send_rule",
            "remove",
            RemoveSendRuleValue,
            ctx,
          );
        }
        if (raw.action === "add") {
          return withParsedValue(
            raw,
            "send_rule",
            "add",
            AddSendRuleValue,
            ctx,
          );
        }
        return rejectAction(ctx);
      case "personal_sender":
        if (raw.action === "remove") {
          return withParsedValue(
            raw,
            "personal_sender",
            "remove",
            PersonalSenderValue,
            ctx,
          );
        }
        if (raw.action === "add") {
          return withParsedValue(
            raw,
            "personal_sender",
            "add",
            PersonalSenderValue,
            ctx,
          );
        }
        return rejectAction(ctx);
      case "links":
        return raw.action === "set"
          ? withParsedValue(raw, "links", "set", LinksValue, ctx)
          : rejectAction(ctx);
      case "auth_mails":
        return raw.action === "set"
          ? withParsedValue(raw, "auth_mails", "set", AuthMailsValue, ctx)
          : rejectAction(ctx);
      case "daily_send_limit":
        return raw.action === "set"
          ? withParsedValue(
              raw,
              "daily_send_limit",
              "set",
              DailySendLimitValue,
              ctx,
            )
          : rejectAction(ctx);
      case "send_attachment":
        return raw.action === "set"
          ? withParsedValue(
              raw,
              "send_attachment",
              "set",
              SendAttachmentValue,
              ctx,
            )
          : rejectAction(ctx);
      case "confirm":
        return raw.action === "set"
          ? withParsedValue(raw, "confirm", "set", ConfirmValue, ctx)
          : rejectAction(ctx);
      case "attachment":
        return raw.action === "set"
          ? withParsedValue(raw, "attachment", "set", AttachmentValue, ctx)
          : rejectAction(ctx);
    }
  });

export const changePermission: OperationDefinition<
  ParsedChangePermission,
  never
> = {
  name: "change_permission",
  actors: ["agent"],
  approvable: true,
  recall: true,
  input: ChangePermissionInput,
  writes: true,
  inScope(ctx, input) {
    if (ctx.actor.type !== "agent") return false;
    const agentId = ctx.actor.agent_id;
    switch (input.item) {
      case "view_rule": {
        if (input.action === "remove") {
          return findViewRule(ctx.db, agentId, input.value.rule_id) !== null;
        }
        if (input.value.address_id !== undefined) {
          const addr = findAddress(ctx.db, input.value.address_id);
          if (addr === null || addr.status === "deleted") return false;
          if (
            addr.kind === "dedicated" &&
            !isAddressOwner(ctx.db, agentId, addr.id) &&
            !hasViewRuleNaming(ctx.db, agentId, "address_id", addr.id)
          ) {
            return false;
          }
        }
        if (
          input.value.service_id !== undefined &&
          !hasConfirmSetting(ctx.db, agentId, input.value.service_id) &&
          !agentUsesService(ctx.db, agentId, input.value.service_id) &&
          // A service the user let it read, though not in its ledger.
          !hasViewRuleNaming(
            ctx.db,
            agentId,
            "service_id",
            input.value.service_id,
          )
        ) {
          return false;
        }
        return true;
      }
      case "send_rule": {
        if (input.action === "add") return true;
        const rule = findSendRule(ctx.db, input.value.rule_id);
        return rule !== null && rule.agent_id === agentId;
      }
      case "personal_sender":
        return input.action === "add"
          ? true
          : hasPersonalSender(ctx.db, agentId, input.value.address_id);
      case "confirm":
        return (
          hasConfirmSetting(ctx.db, agentId, input.value.service_id) ||
          agentUsesService(ctx.db, agentId, input.value.service_id)
        );
      case "links":
      case "auth_mails":
      case "daily_send_limit":
      case "send_attachment":
      case "attachment":
        return findAgent(ctx.db, agentId) !== null;
    }
  },
  tier(ctx, input) {
    if (ctx.actor.type !== "agent") return 3;
    const agent = findAgent(ctx.db, ctx.actor.agent_id);
    if (agent === null) return 3;
    switch (input.item) {
      case "view_rule":
        return input.action === "remove" ? 1 : 2;
      case "send_rule":
        if (input.action === "remove") return 1;
        return input.value.scope === "personal" ? 3 : 2;
      case "personal_sender":
        return input.action === "remove" ? 1 : 3;
      case "links":
        return input.value.mode === "verified_only" ||
          agent.links === input.value.mode
          ? 1
          : 2;
      case "auth_mails":
        return input.value.mode === "hidden" ||
          agent.auth_mails === input.value.mode
          ? 1
          : 2;
      case "daily_send_limit":
        return input.value.limit <= agent.daily_send_limit ? 1 : 2;
      case "send_attachment":
        return input.value.mode === "always" ||
          agent.send_attachment === input.value.mode
          ? 1
          : 2;
      case "confirm": {
        const current = confirmModeOf(ctx.db, agent.id, input.value.service_id);
        return input.value.mode === "always" || current === input.value.mode
          ? 1
          : 2;
      }
      case "attachment": {
        // Compared with the rule that applies to the sender now: its own,
        // else its domain's. Without one, its files are asked for.
        const current =
          findAttachmentRuleFor(ctx.db, agent.id, input.value.sender)?.mode ??
          "ask";
        return ATTACHMENT_MODE_RANK[input.value.mode] <=
          ATTACHMENT_MODE_RANK[current]
          ? 1
          : 2;
      }
    }
  },
  run(ctx, input) {
    if (ctx.actor.type !== "agent") {
      return { status: "not_available", message_id: "A18" };
    }
    const agentId = ctx.actor.agent_id;
    switch (input.item) {
      case "view_rule":
        if (input.action === "remove") {
          deleteViewRule(ctx.db, agentId, input.value.rule_id);
          return { status: "ok", message_id: "A23" };
        }
        insertViewRule(ctx.db, {
          id: newId(ViewRuleId),
          agent_id: agentId,
          address_id: input.value.address_id ?? null,
          sender: input.value.sender ?? null,
          service_id: input.value.service_id ?? null,
          mail_kind: input.value.mail_kind ?? null,
          origin: "manual",
          origin_id: null,
          created_at: ctx.now,
        });
        return { status: "ok", message_id: "A23" };
      case "send_rule":
        if (input.action === "remove") {
          deleteSendRule(ctx.db, agentId, input.value.rule_id);
          return { status: "ok", message_id: "A23" };
        }
        if (input.value.scope !== "dedicated") {
          return { status: "not_available", message_id: "A18" };
        }
        insertSendRule(ctx.db, {
          id: newId(SendRuleId),
          agent_id: agentId,
          scope: "dedicated",
          address_id: null,
          recipient: input.value.recipient,
          created_at: ctx.now,
        });
        return { status: "ok", message_id: "A23" };
      case "personal_sender":
        if (input.action === "remove") {
          stopPersonalSender(ctx.db, agentId, input.value.address_id);
          return { status: "ok", message_id: "A23" };
        }
        return { status: "not_available", message_id: "A18" };
      case "links":
        setAgentLinks(ctx.db, agentId, input.value.mode);
        return { status: "ok", message_id: "A23" };
      case "auth_mails":
        setAgentAuthMails(ctx.db, agentId, input.value.mode);
        return { status: "ok", message_id: "A23" };
      case "daily_send_limit":
        setAgentDailySendLimit(ctx.db, agentId, input.value.limit);
        return { status: "ok", message_id: "A23" };
      case "send_attachment":
        setAgentSendAttachment(ctx.db, agentId, input.value.mode);
        return { status: "ok", message_id: "A23" };
      case "confirm":
        upsertConfirmSetting(ctx.db, {
          agent_id: agentId,
          service_id: input.value.service_id,
          mode: input.value.mode,
        });
        return { status: "ok", message_id: "A23" };
      case "attachment":
        upsertAttachmentRule(
          ctx.db,
          {
            agent_id: agentId,
            sender: input.value.sender,
            mode: input.value.mode,
          },
          ctx.now,
        );
        return { status: "ok", message_id: "A23" };
    }
  },
  storedResult: (result) => result,
};
