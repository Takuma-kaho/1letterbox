import { describe, expect, it } from "vitest";
import { FakeClock } from "../../test/helpers/clock";
import { withDb } from "../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
} from "../../test/helpers/executor";
import { addressRow, agentRow } from "../../test/helpers/rows";
import { FakeWaiter } from "../../test/helpers/waiter";
import { sha256Hex } from "../shared/crypto";
import {
  AddressId,
  CredentialId,
  LedgerEntryId,
  PersonalSenderId,
  SendRuleId,
  ServiceId,
  ViewRuleId,
  newId,
} from "../shared/ids";
import { insertAddress } from "../store/addresses";
import { insertCredential } from "../store/agent-credentials";
import {
  findAgent,
  insertAgent,
  setAgentAuthMails,
  setAgentDailySendLimit,
  setAgentLinks,
  setAgentSendAttachment,
} from "../store/agents";
import {
  confirmModeOf,
  insertConfirmSetting,
  upsertConfirmSetting,
} from "../store/confirm-settings";
import type { Db } from "../store/db";
import { insertLedgerEntry } from "../store/ledger-entries";
import {
  hasPersonalSender,
  insertPersonalSender,
} from "../store/personal-senders";
import { findSendRule, insertSendRule } from "../store/send-rules";
import { insertService } from "../store/services";
import { findViewRule, insertViewRule } from "../store/view-rules";
import { RateLimiter } from "./rate-limiter";
import { OPERATIONS } from "./registry";
import { executeOperation } from "./run-operation";

async function setupPermissionsHarness(db: Db) {
  const clock = new FakeClock(1_700_000_000_000);
  const agent = agentRow({ name: "Muse" });
  const other = agentRow({ name: "Other" });
  insertAgent(db, agent);
  insertAgent(db, other);

  const key = "perm-agent-key-0123456";
  insertCredential(db, {
    id: newId(CredentialId),
    agent_id: agent.id,
    method: "key",
    key_hash: await sha256Hex(key),
    oauth_client_id: null,
    created_at: clock.now(),
  });

  const dedicated = addressRow({ address: "muse@agent.example.com" });
  const personal = addressRow({ kind: "personal", address: "me@gmail.com" });
  const otherPersonal = addressRow({
    kind: "personal",
    address: "other@gmail.com",
  });
  for (const addr of [dedicated, personal, otherPersonal]) {
    insertAddress(db, addr);
  }

  const serviceId = newId(ServiceId);
  const otherServiceId = newId(ServiceId);
  insertService(db, { id: serviceId, name: "GitHub", created_at: clock.now() });
  insertService(db, {
    id: otherServiceId,
    name: "SecretService",
    created_at: clock.now(),
  });

  insertLedgerEntry(db, {
    id: newId(LedgerEntryId),
    agent_id: agent.id,
    address_id: dedicated.id,
    service_id: serviceId,
    source: "issued",
    registered_at: clock.now(),
  });
  insertConfirmSetting(db, {
    agent_id: agent.id,
    service_id: serviceId,
    mode: "none",
  });

  const ownViewRuleId = newId(ViewRuleId);
  const otherViewRuleId = newId(ViewRuleId);
  insertViewRule(db, {
    id: ownViewRuleId,
    agent_id: agent.id,
    address_id: dedicated.id,
    sender: null,
    service_id: serviceId,
    mail_kind: null,
    origin: "manual",
    origin_id: null,
    created_at: clock.now(),
  });
  insertViewRule(db, {
    id: otherViewRuleId,
    agent_id: other.id,
    address_id: null,
    sender: "boss@example.com",
    service_id: null,
    mail_kind: null,
    origin: "manual",
    origin_id: null,
    created_at: clock.now(),
  });

  const ownDedicatedSendRuleId = newId(SendRuleId);
  const ownPersonalSendRuleId = newId(SendRuleId);
  const otherSendRuleId = newId(SendRuleId);
  insertSendRule(db, {
    id: ownDedicatedSendRuleId,
    agent_id: agent.id,
    scope: "dedicated",
    address_id: null,
    recipient: "@example.com",
    created_at: clock.now(),
  });
  insertSendRule(db, {
    id: ownPersonalSendRuleId,
    agent_id: agent.id,
    scope: "personal",
    address_id: personal.id,
    recipient: "alice@example.com",
    created_at: clock.now(),
  });
  insertSendRule(db, {
    id: otherSendRuleId,
    agent_id: other.id,
    scope: "dedicated",
    address_id: null,
    recipient: "@other.example",
    created_at: clock.now(),
  });

  insertPersonalSender(db, {
    id: newId(PersonalSenderId),
    agent_id: agent.id,
    address_id: personal.id,
    allowed_at: clock.now(),
  });
  insertPersonalSender(db, {
    id: newId(PersonalSenderId),
    agent_id: other.id,
    address_id: otherPersonal.id,
    allowed_at: clock.now(),
  });

  // Start relaxed so narrowing tests can tighten each single-value setting.
  setAgentLinks(db, agent.id, "all");
  setAgentAuthMails(db, agent.id, "shown");
  setAgentDailySendLimit(db, agent.id, 40);
  setAgentSendAttachment(db, agent.id, "within_range");

  const deps = {
    db,
    clock,
    rateLimiter: new RateLimiter(clock),
    operations: OPERATIONS,
    config: {
      address_domain: TEST_ADDRESS_DOMAIN,
      encryption_key: TEST_ENCRYPTION_KEY,
    },
    waiter: new FakeWaiter(clock),
  };

  const call = (operation: string, input: unknown) =>
    executeOperation(deps, {
      channel: "mcp",
      credential: { method: "key", key },
      operation,
      input,
    });

  return {
    agent,
    other,
    dedicated,
    personal,
    otherPersonal,
    serviceId,
    otherServiceId,
    ownViewRuleId,
    otherViewRuleId,
    ownDedicatedSendRuleId,
    ownPersonalSendRuleId,
    otherSendRuleId,
    call,
  };
}

describe("get_my_permissions", () => {
  it("returns only the calling agent's own permissions, send rules, and allowed personal senders", async () => {
    await withDb(async (db) => {
      const h = await setupPermissionsHarness(db);
      const res = await h.call("get_my_permissions", {});
      expect(res.kind).toBe("result");
      if (res.kind !== "result") return;
      expect(res.result.status).toBe("ok");
      expect(res.result.data).toEqual({
        permissions: {
          view_rules: [
            {
              rule_id: h.ownViewRuleId,
              address_id: h.dedicated.id,
              address: "muse@agent.example.com",
              sender: null,
              service_id: h.serviceId,
              service: "GitHub",
              mail_kind: null,
              origin: "manual",
            },
          ],
          auth_mails: "shown",
          confirm_settings: [
            { service_id: h.serviceId, service: "GitHub", mode: "none" },
          ],
          attachment_rules: [],
          links: "all",
          personal_senders: [
            { address_id: h.personal.id, address: "me@gmail.com" },
          ],
          send_rules: {
            dedicated: [
              { rule_id: h.ownDedicatedSendRuleId, recipient: "@example.com" },
            ],
            personal: [
              {
                rule_id: h.ownPersonalSendRuleId,
                address_id: h.personal.id,
                recipient: "alice@example.com",
              },
            ],
          },
          daily_send_limit: 40,
          send_attachment: "within_range",
        },
      });
    });
  });
});

describe("change_permission", () => {
  it("allows narrowing every rule and single-value setting immediately (tier 1)", async () => {
    await withDb(async (db) => {
      const h = await setupPermissionsHarness(db);

      const narrowingCalls = [
        // No-op keeping current relaxed values is tier 1.
        {
          item: "links",
          action: "set",
          value: { mode: "all" },
          request_key: "perm-noop-0001",
        },
        {
          item: "auth_mails",
          action: "set",
          value: { mode: "shown" },
          request_key: "perm-noop-0002",
        },
        {
          item: "send_attachment",
          action: "set",
          value: { mode: "within_range" },
          request_key: "perm-noop-0003",
        },
        {
          item: "confirm",
          action: "set",
          value: { service_id: h.serviceId, mode: "none" },
          request_key: "perm-noop-0004",
        },
        // Strict narrowing changes:
        {
          item: "view_rule",
          action: "remove",
          value: { rule_id: h.ownViewRuleId },
          request_key: "perm-nar-0001",
        },
        {
          item: "send_rule",
          action: "remove",
          value: { rule_id: h.ownDedicatedSendRuleId },
          request_key: "perm-nar-0002",
        },
        {
          item: "send_rule",
          action: "remove",
          value: { rule_id: h.ownPersonalSendRuleId },
          request_key: "perm-nar-0003",
        },
        {
          item: "personal_sender",
          action: "remove",
          value: { address_id: h.personal.id },
          request_key: "perm-nar-0004",
        },
        {
          item: "links",
          action: "set",
          value: { mode: "verified_only" },
          request_key: "perm-nar-0005",
        },
        {
          item: "auth_mails",
          action: "set",
          value: { mode: "hidden" },
          request_key: "perm-nar-0006",
        },
        {
          item: "daily_send_limit",
          action: "set",
          value: { limit: 10 },
          request_key: "perm-nar-0007",
        },
        {
          item: "send_attachment",
          action: "set",
          value: { mode: "always" },
          request_key: "perm-nar-0008",
        },
        {
          item: "confirm",
          action: "set",
          value: { service_id: h.serviceId, mode: "always" },
          request_key: "perm-nar-0009",
        },
      ];

      for (const input of narrowingCalls) {
        const res = await h.call("change_permission", input);
        expect(res.kind === "result" && res.result).toMatchObject({
          status: "ok",
          message_id: "A23",
        });
      }

      expect(findViewRule(db, h.agent.id, h.ownViewRuleId)).toBeNull();
      expect(findSendRule(db, h.ownDedicatedSendRuleId)).toBeNull();
      expect(findSendRule(db, h.ownPersonalSendRuleId)).toBeNull();
      expect(hasPersonalSender(db, h.agent.id, h.personal.id)).toBe(false);
      expect(confirmModeOf(db, h.agent.id, h.serviceId)).toBe("always");
      expect(findAgent(db, h.agent.id)).toMatchObject({
        links: "verified_only",
        auth_mails: "hidden",
        daily_send_limit: 10,
        send_attachment: "always",
      });
    });
  });

  it("refuses widening permissions with not_available (A18) in v1 (SEC02)", async () => {
    await withDb(async (db) => {
      const h = await setupPermissionsHarness(db);
      // Tighten first so every single-value call below is a widening attempt.
      setAgentLinks(db, h.agent.id, "verified_only");
      setAgentAuthMails(db, h.agent.id, "hidden");
      setAgentDailySendLimit(db, h.agent.id, 10);
      setAgentSendAttachment(db, h.agent.id, "always");
      upsertConfirmSetting(db, {
        agent_id: h.agent.id,
        service_id: h.serviceId,
        mode: "always",
      });

      const wideningCalls = [
        {
          item: "view_rule",
          action: "add",
          value: { mail_kind: "notice" },
          request_key: "perm-wide-0001",
        },
        {
          item: "send_rule",
          action: "add",
          value: { scope: "dedicated", recipient: "@other.example" },
          request_key: "perm-wide-0002",
        },
        {
          item: "send_rule",
          action: "add",
          value: {
            scope: "personal",
            address_id: h.personal.id,
            recipient: "@other.example",
          },
          request_key: "perm-wide-0003",
        },
        {
          item: "personal_sender",
          action: "add",
          value: { address_id: h.personal.id },
          request_key: "perm-wide-0004",
        },
        {
          item: "links",
          action: "set",
          value: { mode: "all" },
          request_key: "perm-wide-0005",
        },
        {
          item: "auth_mails",
          action: "set",
          value: { mode: "shown" },
          request_key: "perm-wide-0006",
        },
        {
          item: "daily_send_limit",
          action: "set",
          value: { limit: 11 },
          request_key: "perm-wide-0007",
        },
        {
          item: "send_attachment",
          action: "set",
          value: { mode: "within_range" },
          request_key: "perm-wide-0008",
        },
        {
          item: "confirm",
          action: "set",
          value: { service_id: h.serviceId, mode: "none" },
          request_key: "perm-wide-0009",
        },
      ];

      for (const input of wideningCalls) {
        const res = await h.call("change_permission", input);
        expect(res.kind === "result" && res.result).toMatchObject({
          status: "not_available",
          message_id: "A18",
        });
      }
    });
  });

  it("enforces SEC01 scope and rejects invalid actions or values with invalid_input (A08)", async () => {
    await withDb(async (db) => {
      const h = await setupPermissionsHarness(db);

      // SEC01: another agent's view_rule, send_rule, personal_sender, or service returns not_found.
      const outOfScopeCalls = [
        {
          item: "view_rule",
          action: "remove",
          value: { rule_id: h.otherViewRuleId },
          request_key: "perm-sec01-001",
        },
        {
          item: "send_rule",
          action: "remove",
          value: { rule_id: h.otherSendRuleId },
          request_key: "perm-sec01-002",
        },
        {
          item: "personal_sender",
          action: "remove",
          value: { address_id: h.otherPersonal.id },
          request_key: "perm-sec01-003",
        },
        {
          item: "personal_sender",
          action: "remove",
          value: { address_id: newId(AddressId) },
          request_key: "perm-sec01-004",
        },
        {
          item: "confirm",
          action: "set",
          value: { service_id: h.otherServiceId, mode: "always" },
          request_key: "perm-sec01-005",
        },
      ];
      for (const input of outOfScopeCalls) {
        const res = await h.call("change_permission", input);
        expect(res.kind === "result" && res.result).toMatchObject({
          status: "not_found",
          message_id: "A07",
        });
      }

      // Invalid action/value combinations return invalid_input (A08).
      const badInputs = [
        {
          item: "view_rule",
          action: "set",
          value: {},
          request_key: "perm-bad-0001",
        },
        {
          item: "view_rule",
          action: "add",
          value: {},
          request_key: "perm-bad-0002",
        },
        {
          item: "send_rule",
          action: "set",
          value: {},
          request_key: "perm-bad-0003",
        },
        {
          item: "personal_sender",
          action: "set",
          value: {},
          request_key: "perm-bad-0004",
        },
        {
          item: "links",
          action: "remove",
          value: {},
          request_key: "perm-bad-0005",
        },
        {
          item: "auth_mails",
          action: "add",
          value: {},
          request_key: "perm-bad-0006",
        },
        {
          item: "daily_send_limit",
          action: "remove",
          value: {},
          request_key: "perm-bad-0007",
        },
        {
          item: "daily_send_limit",
          action: "set",
          value: { limit: 0 },
          request_key: "perm-bad-0008",
        },
        {
          item: "send_attachment",
          action: "remove",
          value: {},
          request_key: "perm-bad-0009",
        },
        {
          item: "confirm",
          action: "add",
          value: {},
          request_key: "perm-bad-0010",
        },
      ];
      for (const input of badInputs) {
        const res = await h.call("change_permission", input);
        expect(res.kind === "result" && res.result).toMatchObject({
          status: "invalid_input",
          message_id: "A08",
        });
      }
    });
  });
});
