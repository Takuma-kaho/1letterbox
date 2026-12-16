// list_approvals: the requests waiting for the user, for the approval page.
// It says which agent asks, for what, about which service or sender and
// address, whether the sender was verified, and until when. It never holds
// a code's value: only the code's row is read, not decrypted.
// `about` asks for the agent's name of one request, decided or not, so the
// page can say whose request a message is about after a decision.
// See docs/04_design/02_internal/04_screen_detail.md「3-4. S04 承認」 and
// docs/04_design/01_external/04_crud.md「2-3. 権限と設定」
import { dedicatedUsage, atSendLimit } from "../../store/send-budget";
import { z } from "zod";
import {
  AddressId,
  CodeId,
  MailId,
  OutgoingMailId,
  ServiceId,
} from "../../shared/ids";
import {
  SCREEN_API,
  type ApprovalItem,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import { findAddress, findAddressOwner } from "../../store/addresses";
import { findAgent, listAgents } from "../../store/agents";
import {
  findApproval,
  listPendingApprovals,
  type ApprovalRow,
} from "../../store/approval-requests";
import { findGivableCode } from "../../store/codes";
import { findMail, listAttachmentsByMail } from "../../store/mails";
import type { Db } from "../../store/db";
import {
  findOutgoingMail,
  listOutgoingAttachments,
} from "../../store/outgoing-mails";
import { listSendRules, unmatchedRecipients } from "../../store/send-rules";
import { findService } from "../../store/services";
import { attachmentAccess } from "../mails/attachment-access";
import { codeForAgent } from "../mails/get-code";
import { screenAgentAvatarOf } from "../agents/manage-agents";
import type { OperationDefinition, OperationContext } from "../core/operation";

export type { ApprovalItem };

type Input = ParsedScreenInput<"list_approvals">;
type Output = ScreenOutput<"list_approvals">;

export const listApprovals: OperationDefinition<Input, Output> = {
  name: "list_approvals",
  actors: ["user"],
  input: SCREEN_API.list_approvals.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    const full = atSendLimit(ctx);
    const approvals = listPendingApprovals(ctx.db, ctx.now).map((row) =>
      screenApproval(ctx, row, full),
    );
    const about =
      input.about === undefined ? null : findApproval(ctx.db, input.about);
    return {
      status: "ok",
      data: {
        approvals,
        about_agent:
          about === null
            ? null
            : (findAgent(ctx.db, about.agent_id)?.name ?? null),
      },
      message_id: "A23",
    };
  },
};

export function screenApproval(
  ctx: OperationContext,
  row: ApprovalRow,
  full = atSendLimit(ctx),
) {
  const item = approvalItemOf(ctx.db, row);
  if (item.kind === "send") {
    if (ctx.sendingPaused) item.send_blocked = "E13";
    else if (!item.from_personal && full && ctx.limits.edition === "hosted") {
      item.send_blocked = "E10";
      item.send_usage = {
        used: dedicatedUsage(ctx.db, ctx.now),
        limit: ctx.limits.limits.monthly_dedicated_sends,
      };
    }
  }
  return item;
}

/** Format a waiting approval row for the screen without ever reading secret code values. */
export function approvalItemOf(db: Db, row: ApprovalRow): ApprovalItem {
  const agent = findAgent(db, row.agent_id);
  const base = {
    approval_id: row.id,
    agent_name: agent?.name ?? "",
    agent_avatar:
      agent === null ? null : screenAgentAvatarOf(agent.id, agent.avatar),
    kind: row.kind,
    operation: row.operation,
    created_at: toIso(row.created_at),
    expires_at: toIso(row.expires_at),
  };
  if (row.kind === "code") {
    const codeId = CodeId.safeParse(row.target_id);
    const found = codeId.success ? findGivableCode(db, codeId.data) : null;
    const code = found === null ? null : codeForAgent(db, row.agent_id, found);
    return {
      ...base,
      service:
        code === null
          ? null
          : ((code.service_id === null
              ? null
              : findService(db, code.service_id)?.name) ??
            code.from_address.slice(code.from_address.lastIndexOf("@") + 1)),
      address:
        code === null
          ? null
          : (findAddress(db, code.address_id)?.address ?? null),
      sender_verified: code?.sender_verified ?? null,
      details: [],
    };
  }
  if (row.kind === "send") {
    const outgoingId = OutgoingMailId.safeParse(row.target_id);
    const outgoing = outgoingId.success
      ? findOutgoingMail(db, outgoingId.data)
      : null;
    if (outgoing === null) {
      return {
        ...base,
        service: null,
        address: null,
        sender_verified: null,
        details: [],
      };
    }
    const attachments = listOutgoingAttachments(db, outgoing.id);
    const details: { name: string; value: string }[] = [
      { name: "to", value: outgoing.to.join(", ") },
      ...(outgoing.cc.length > 0
        ? [{ name: "cc", value: outgoing.cc.join(", ") }]
        : []),
      { name: "subject", value: outgoing.subject },
      { name: "body", value: outgoing.body },
      ...(attachments.length > 0
        ? [
            {
              name: "attachments",
              value: attachments
                .map((att) => `${att.name} (${att.size} B)`)
                .join(", "),
            },
          ]
        : []),
    ];
    const from = findAddress(db, outgoing.from_address_id);
    const allowable =
      from?.kind === "dedicated"
        ? unmatchedRecipients(
            [...outgoing.to, ...outgoing.cc],
            listSendRules(db, row.agent_id, "dedicated"),
          )
        : [];
    return {
      ...base,
      service: null,
      address: from?.address ?? null,
      sender_verified: null,
      from_personal: from?.kind === "personal",
      ...(allowable.length > 0 ? { allowable_recipients: allowable } : {}),
      details,
    };
  }
  if (row.kind === "attachment") return attachmentItemOf(db, row, base);
  const input = z
    .record(z.string(), z.unknown())
    .safeParse(row.operation_input);
  const fields = input.success ? input.data : {};
  const nested = z.record(z.string(), z.unknown()).safeParse(fields.value);
  const nestedFields = nested.success ? nested.data : null;

  const addressId = AddressId.safeParse(
    fields.address_id ?? nestedFields?.address_id,
  );
  const addressRow = addressId.success ? findAddress(db, addressId.data) : null;
  const serviceId = ServiceId.safeParse(
    fields.service_id ?? nestedFields?.service_id,
  );
  const resolvedService =
    typeof fields.service === "string"
      ? fields.service
      : serviceId.success
        ? (findService(db, serviceId.data)?.name ?? null)
        : null;

  const details: { name: string; value: string }[] = [];
  // Security design 5-3: show when the user paused an address on resume approval.
  if (
    row.operation === "resume_address" &&
    addressRow !== null &&
    addressRow.paused_at !== null
  ) {
    details.push({ name: "paused_at", value: toIso(addressRow.paused_at) });
  }
  for (const [name, value] of Object.entries(fields)) {
    if (
      [
        "request_key",
        "service",
        "service_id",
        "address_id",
        "address",
      ].includes(name)
    ) {
      continue;
    }
    if (name === "value" && nestedFields !== null) {
      for (const [subName, subValue] of Object.entries(nestedFields)) {
        if (subValue === undefined) continue;
        if (subName === "address_id" && addressRow !== null) continue;
        if (subName === "service_id" && resolvedService !== null) continue;
        details.push({ name: subName, value: formatDetailValue(subValue) });
      }
      continue;
    }
    if (value === undefined) continue;
    details.push({ name, value: formatDetailValue(value) });
  }

  const handsOver =
    row.operation === "transfer_address" || row.operation === "share_address";
  return {
    ...base,
    service: resolvedService,
    address:
      addressRow?.address ??
      (typeof fields.address === "string" ? fields.address : null),
    sender_verified: null,
    details,
    ...(handsOver && addressRow !== null
      ? {
          agent_choices: agentChoices(
            db,
            addressRow.id,
            typeof fields.to_agent_name === "string"
              ? fields.to_agent_name
              : null,
          ),
        }
      : {}),
  };
}

/**
 * The agents an address can go to (not revoked, not its owner), with the one
 * the requesting agent named marked. Names are compared ignoring case. Names
 * may repeat, so when more than one agent has the name, none is marked and
 * the user chooses.
 */
function agentChoices(
  db: Db,
  addressId: AddressId,
  namedAgent: string | null,
): NonNullable<ApprovalItem["agent_choices"]> {
  const ownerId = findAddressOwner(db, addressId);
  const wanted = namedAgent?.trim().toLowerCase() ?? null;
  const agents = listAgents(db).filter(
    (agent) => agent.status !== "revoked" && agent.id !== ownerId,
  );
  const isNamed = (name: string) =>
    wanted !== null && name.trim().toLowerCase() === wanted;
  const onlyOne = agents.filter((agent) => isNamed(agent.name)).length === 1;
  return agents.map((agent) => ({
    agent_id: agent.id,
    name: agent.name,
    avatar: screenAgentAvatarOf(agent.id, agent.avatar),
    suspended: agent.status === "suspended",
    suggested: onlyOne && isNamed(agent.name),
  }));
}

function formatDetailValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(", ");
  return String(value);
}

/**
 * Received files: the mail's sender and subject, and the files the request
 * would give (files that are never given are left out). The subject is
 * written by the sender, so the screen shows it as mail content.
 */
function attachmentItemOf(
  db: Db,
  row: ApprovalRow,
  base: Pick<
    ApprovalItem,
    | "approval_id"
    | "agent_name"
    | "agent_avatar"
    | "kind"
    | "operation"
    | "created_at"
    | "expires_at"
  >,
): ApprovalItem {
  const mailId = MailId.safeParse(row.target_id);
  const mail = mailId.success ? findMail(db, mailId.data) : null;
  if (mail === null)
    return {
      ...base,
      service: null,
      address: null,
      sender_verified: null,
      details: [],
    };
  const files = listAttachmentsByMail(db, mail.id).filter(
    (file) =>
      attachmentAccess({ db, agentId: row.agent_id, mail, now: 0 }, file)
        .status !== "withheld",
  );
  return {
    ...base,
    service: null,
    address: findAddress(db, mail.address_id)?.address ?? null,
    sender_verified: mail.sender_verified,
    ...(mail.sender_verified && mail.from_address !== ""
      ? { allowable_sender: mail.from_address.toLowerCase() }
      : {}),
    details: [
      { name: "from", value: mail.from_address },
      { name: "subject", value: mail.subject },
      {
        name: "attachments",
        value: files.map((file) => `${file.name} (${file.size} B)`).join(", "),
      },
    ],
  };
}
