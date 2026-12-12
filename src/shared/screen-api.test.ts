import { describe, expect, it } from "vitest";
import {
  AddressId,
  AgentId,
  ApprovalId,
  MailId,
  OutgoingMailId,
  SendRuleId,
  ServiceId,
  ViewRuleId,
  newId,
} from "./ids";
import { RequestKey } from "./inputs";
import {
  SCREEN_API,
  ScreenAddressSchema,
  screenResultSchema,
} from "./screen-api";

describe("SCREEN_API inputs (home, approvals, agents)", () => {
  it("validates RequestKey length bounds", () => {
    expect(RequestKey.safeParse("1234567").success).toBe(false);
    expect(RequestKey.safeParse("12345678").success).toBe(true);
    expect(RequestKey.safeParse("a".repeat(101)).success).toBe(false);
  });

  it("trims and enforces length bounds on agent names", () => {
    const parsed = SCREEN_API.register_agent.input.parse({
      name: "  Muse-Main  ",
    });
    expect(parsed.name).toBe("Muse-Main");
    expect(
      SCREEN_API.register_agent.input.safeParse({ name: "   " }).success,
    ).toBe(false);
    expect(
      SCREEN_API.register_agent.input.safeParse({ name: "a".repeat(51) })
        .success,
    ).toBe(false);
  });

  it("rejects unknown fields on strict input objects", () => {
    const approvalId = newId(ApprovalId);
    expect(
      SCREEN_API.approve.input.safeParse({
        approval_id: approvalId,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("requires at least one condition when adding a view_rule via change_agent_permission", () => {
    const agentId = newId(AgentId);
    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "view_rule",
        action: "add",
        value: {},
      }).success,
    ).toBe(false);

    const valid = SCREEN_API.change_agent_permission.input.safeParse({
      agent_id: agentId,
      item: "view_rule",
      action: "add",
      value: { sender: "  News@Example.COM " },
    });
    expect(valid.success).toBe(true);
    if (
      valid.success &&
      valid.data.item === "view_rule" &&
      valid.data.action === "add"
    ) {
      expect(valid.data.value.sender).toBe("news@example.com");
    }
  });

  it("accepts removing a view_rule and updating confirm settings without request_key", () => {
    const agentId = newId(AgentId);
    const ruleId = newId(ViewRuleId);
    const serviceId = newId(ServiceId);

    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "view_rule",
        action: "remove",
        value: { rule_id: ruleId },
      }).success,
    ).toBe(true);

    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "confirm",
        action: "set",
        value: { service_id: serviceId, mode: "none" },
      }).success,
    ).toBe(true);

    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        request_key: "key-should-fail",
        item: "links",
        action: "set",
        value: { mode: "all" },
      }).success,
    ).toBe(false);
  });

  it("prevents mixing up branded IDs across fields", () => {
    const addressId = newId(AddressId);
    const agentId = newId(AgentId);
    expect(
      SCREEN_API.get_agent.input.safeParse({ agent_id: addressId }).success,
    ).toBe(false);
    expect(
      SCREEN_API.get_agent.input.safeParse({ agent_id: agentId }).success,
    ).toBe(true);
  });
});

describe("screenResultSchema", () => {
  it("validates a home summary OpResult and rejects unknown message IDs", () => {
    const agentId = newId(AgentId);
    const schema = screenResultSchema("get_home_summary");
    const valid = schema.safeParse({
      status: "ok",
      data: {
        pending_approval_count: 0,
        quarantined_count: 1,
        warnings: [{ id: "W05", agent_id: agentId, agent_name: "Muse-Dev" }],
        approvals: [],
        agents: [
          {
            agent_id: agentId,
            name: "Muse-Dev",
            avatar: null,
            status: "suspended",
            suspended_reason: "anomaly",
            credential_method: "oauth",
            address_count: 2,
            addresses: ["one@agent.example", "two@agent.example"],
            pending_approval_count: 0,
            last_used_at: null,
            last_activity: {
              operation: "list_mails",
              result: "ok",
              at: "2026-12-03T12:05:00.000Z",
            },
            created_at: "2026-12-03T12:00:00.000Z",
          },
        ],
        locale: "ja",
        retention_days: 90,
        profile: { name: "Owner", github_login: "owner", avatar: null },
      },
      message_id: "A23",
    });
    expect(valid.success).toBe(true);

    expect(
      schema.safeParse({
        status: "ok",
        message_id: "NO_SUCH_MESSAGE",
      }).success,
    ).toBe(false);
  });

  it("validates an error OpResult with screen message IDs and message_params", () => {
    const schema = screenResultSchema("approve");
    expect(
      schema.safeParse({
        status: "not_found",
        message_id: "I13",
        message_params: { agent: "Muse-Dev" },
      }).success,
    ).toBe(true);
  });
});

describe("SCREEN_API inputs and results (addresses and mail)", () => {
  it("normalises sender and accepts null kind on set_sender_kind", () => {
    const set = SCREEN_API.set_sender_kind.input.parse({
      sender: "  Billing@Example.COM ",
      kind: "notice",
      request_key: "key-kind-01",
    });
    expect(set).toEqual({
      sender: "billing@example.com",
      kind: "notice",
      request_key: "key-kind-01",
    });
    expect(
      SCREEN_API.set_sender_kind.input.parse({
        sender: "billing@example.com",
        kind: null,
        request_key: "key-kind-02",
      }).kind,
    ).toBeNull();
  });

  it("validates unshare_agent_address with or without agent_id and rejects request_key", () => {
    const addressId = newId(AddressId);
    const agentId = newId(AgentId);
    expect(
      SCREEN_API.unshare_agent_address.input.safeParse({
        address_id: addressId,
        agent_id: agentId,
      }).success,
    ).toBe(true);
    expect(
      SCREEN_API.unshare_agent_address.input.safeParse({
        address_id: addressId,
      }).success,
    ).toBe(true);
    expect(
      SCREEN_API.unshare_agent_address.input.safeParse({
        address_id: addressId,
        request_key: "key-not-allowed",
      }).success,
    ).toBe(false);
    expect(ScreenAddressSchema.shape.status.safeParse("deleted").success).toBe(
      false,
    );
  });

  it("applies default limit and accepts stage 6 sent tab and send permission inputs", () => {
    const agentId = newId(AgentId);
    const sendRuleId = newId(SendRuleId);
    expect(SCREEN_API.list_all_mails.input.parse({}).limit).toBe(20);
    expect(
      SCREEN_API.list_all_mails.input.safeParse({ tab: "sent" }).success,
    ).toBe(true);
    expect(
      SCREEN_API.list_all_mails.input.safeParse({ tab: "quarantine" }).success,
    ).toBe(true);
    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "send_rule",
        action: "add",
        value: { scope: "dedicated", recipient: "  @Example.COM " },
      }).success,
    ).toBe(true);
    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "send_rule",
        action: "add",
        value: { scope: "dedicated", recipient: "not-an-email" },
      }).success,
    ).toBe(false);
    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "send_rule",
        action: "remove",
        value: { rule_id: sendRuleId },
      }).success,
    ).toBe(true);
    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "daily_send_limit",
        action: "set",
        value: { limit: 50 },
      }).success,
    ).toBe(true);
    expect(
      SCREEN_API.change_agent_permission.input.safeParse({
        agent_id: agentId,
        item: "send_attachment",
        action: "set",
        value: { mode: "within_range" },
      }).success,
    ).toBe(true);
  });

  it("validates read_any_mail input IDs (received and outgoing) and full OpResult shape", () => {
    const addressId = newId(AddressId);
    const mailId = newId(MailId);
    const outgoingId = newId(OutgoingMailId);
    expect(
      SCREEN_API.read_any_mail.input.safeParse({ mail_id: addressId }).success,
    ).toBe(false);
    expect(
      SCREEN_API.read_any_mail.input.safeParse({ mail_id: mailId }).success,
    ).toBe(true);
    expect(
      SCREEN_API.read_any_mail.input.safeParse({ mail_id: outgoingId }).success,
    ).toBe(true);

    const schema = screenResultSchema("read_any_mail");
    expect(
      schema.safeParse({
        status: "ok",
        data: {
          mail_id: mailId,
          direction: "received",
          address_id: addressId,
          to: "bot@agent.example.com",
          cc: [],
          from: "noreply@example.com",
          sender_domain: "example.com",
          subject: "Hello",
          received_at: "2026-12-04T01:00:00.000Z",
          delete_at: null,
          kind: "notice",
          status: "normal",
          outgoing_status: null,
          sender_agent: null,
          sender_verified: true,
          risk: [],
          readable_agents: [],
          text: "Body text",
          sanitized_html: null,
          has_blocked_images: false,
          attachments: [],
          candidate_services: [],
        },
        message_id: "A23",
      }).success,
    ).toBe(true);

    expect(
      screenResultSchema("discard_quarantined").safeParse({
        status: "ok",
        message_id: "I12",
      }).success,
    ).toBe(true);
  });
});
