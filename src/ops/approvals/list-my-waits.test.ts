// list_my_waits: recover lost request_ids newest first, strictly scoped to the
// calling agent (SEC01) and never exposing inputs, results, codes, or mail
// contents (SEC07/SEC08).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { onlyApprovalId, requestIdOf } from "../../../test/helpers/approvals";
import { codeSetup } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
  agentCaller,
} from "../../../test/helpers/executor";
import { addressRow, agentRow, userRow } from "../../../test/helpers/rows";
import { FakeWaiter } from "../../../test/helpers/waiter";
import {
  CALL_WAIT_MS,
  CODE_APPROVAL_TTL_MS,
  CODE_WAIT_MS,
} from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import {
  ApprovalId,
  CredentialId,
  LedgerEntryId,
  SessionId,
  WaitId,
  newId,
} from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import { insertAgent } from "../../store/agents";
import { insertCredential } from "../../store/agent-credentials";
import { insertApproval } from "../../store/approval-requests";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { insertSession } from "../../store/sessions";
import { insertUser } from "../../store/users";
import { insertWait } from "../../store/waits";
import { RateLimiter } from "../core/rate-limiter";
import { OPERATIONS } from "../core/registry";
import { executeOperation } from "../core/run-operation";
import { FakeClock } from "../../../test/helpers/clock";

const WaitOutput = z.strictObject({
  waits: z.array(
    z.strictObject({
      request_id: WaitId,
      tool: z.string(),
      status: z.string(),
      started_at: z.iso.datetime(),
      expires_at: z.iso.datetime(),
    }),
  ),
});

function waitsOf(outcome: unknown) {
  if (
    typeof outcome === "object" &&
    outcome !== null &&
    "result" in outcome &&
    typeof outcome.result === "object" &&
    outcome.result !== null &&
    "data" in outcome.result
  ) {
    return WaitOutput.parse(outcome.result.data).waits;
  }
  throw new Error("expected wait list result");
}

describe("list_my_waits", () => {
  it("lists caller waits newest first, scopes to caller (SEC01), and never leaks inputs or secrets (SEC07)", async () => {
    const outcome = await withDb(async (db) => {
      const a1 = await agentCaller(db, agentRow({ name: "Muse-1" }));
      const a2 = await agentCaller(
        db,
        agentRow({ name: "Muse-2" }),
        "other-key-0123456789",
      );
      const now = a1.clock.now();
      const approvalId = newId(ApprovalId);
      insertApproval(db, {
        id: approvalId,
        agent_id: a1.agent.id,
        kind: "send",
        target_id: null,
        operation: null,
        operation_input: null,
        status: "pending",
        created_at: now,
        expires_at: now + 60_000,
        decided_at: null,
      });
      const w1 = newId(WaitId);
      const w2 = newId(WaitId);
      const otherWait = newId(WaitId);
      insertWait(db, {
        id: w1,
        agent_id: a1.agent.id,
        tool: "get_code",
        input: { service: "SecretBank", secret_hint: "TOP_SECRET_999" },
        status: "waiting_arrival",
        approval_id: null,
        result: null,
        started_at: now - 5_000,
        expires_at: now + CODE_WAIT_MS,
      });
      insertWait(db, {
        id: w2,
        agent_id: a1.agent.id,
        tool: "send_mail",
        input: { body: "CONFIDENTIAL_MAIL_BODY", to: ["vip@example.com"] },
        status: "waiting_approval",
        approval_id: approvalId,
        result: null,
        started_at: now,
        expires_at: now + 60_000,
      });
      insertWait(db, {
        id: otherWait,
        agent_id: a2.agent.id,
        tool: "send_mail",
        input: { body: "OTHER_AGENT_MAIL" },
        status: "waiting_approval",
        approval_id: null,
        result: null,
        started_at: now + 1_000,
        expires_at: now + 60_000,
      });

      const res = await a1.call("list_my_waits", {});
      const limited = await a1.call("list_my_waits", { limit: 1 });
      const badLimit = await a1.call("list_my_waits", { limit: 100 });
      return { res, limited, badLimit, w1, w2, otherWait };
    });

    const waits = waitsOf(outcome.res);
    expect(waits.map((w) => [w.request_id, w.tool, w.status])).toEqual([
      [outcome.w2, "send_mail", "waiting_approval"],
      [outcome.w1, "get_code", "waiting_arrival"],
    ]);
    const serialized = JSON.stringify(outcome.res);
    expect(serialized).not.toContain("TOP_SECRET_999");
    expect(serialized).not.toContain("CONFIDENTIAL_MAIL_BODY");
    expect(serialized).not.toContain("vip@example.com");
    expect(serialized).not.toContain(outcome.otherWait);

    expect(waitsOf(outcome.limited).map((w) => w.request_id)).toEqual([
      outcome.w2,
    ]);
    expect(outcome.badLimit).toMatchObject({
      result: { status: "invalid_input", message_params: { field: "limit" } },
    });
  });

  it("reports overdue arrival/pending waits accurately while keeping approved code waits redeemable", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      await t.addCode({ value: "884422" });

      // 1. Approved code wait: approved right before TTL, checked after original TTL.
      const codeWait = await t.getCode();
      const codeWaitId = requestIdOf(codeWait);
      t.clock.advance(CODE_APPROVAL_TTL_MS - CALL_WAIT_MS - 30_000);
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      t.clock.advance(60_000); // Past original wait.expires_at, still within CODE_AFTER_APPROVAL_MS.

      // 2. Overdue waiting_arrival and overdue pending waiting_approval.
      const now = t.clock.now();
      const overdueArrival = newId(WaitId);
      insertWait(db, {
        id: overdueArrival,
        agent_id: t.agent.id,
        tool: "get_code",
        input: {},
        status: "waiting_arrival",
        approval_id: null,
        result: null,
        started_at: now - 400_000,
        expires_at: now - 1_000,
      });
      const pendingApprovalId = newId(ApprovalId);
      insertApproval(db, {
        id: pendingApprovalId,
        agent_id: t.agent.id,
        kind: "operation",
        target_id: null,
        operation: "register_service",
        operation_input: null,
        status: "pending",
        created_at: now - 4_000_000,
        expires_at: now - 1_000,
        decided_at: null,
      });
      const overdueApproval = newId(WaitId);
      insertWait(db, {
        id: overdueApproval,
        agent_id: t.agent.id,
        tool: "register_service",
        input: {},
        status: "waiting_approval",
        approval_id: pendingApprovalId,
        result: null,
        started_at: now - 4_000_000,
        expires_at: now - 1_000,
      });

      const key = "list-waits-code-key-01234";
      insertCredential(db, {
        id: newId(CredentialId),
        agent_id: t.agent.id,
        method: "key",
        key_hash: await sha256Hex(key),
        oauth_client_id: null,
        app_name: null,
        app_key: null,
        consent_hash: null,
        created_at: now,
      });
      const listed = await executeOperation(
        {
          db,
          clock: t.clock,
          rateLimiter: new RateLimiter(t.clock),
          operations: OPERATIONS,
          config: {
            address_domain: TEST_ADDRESS_DOMAIN,
            encryption_key: TEST_ENCRYPTION_KEY,
          },
          waiter: new FakeWaiter(t.clock),
        },
        {
          channel: "mcp",
          credential: { method: "key", key },
          operation: "list_my_waits",
          input: {},
        },
      );
      return { listed, codeWaitId, overdueArrival, overdueApproval };
    });

    const byId = new Map(
      waitsOf(outcome.listed).map((w) => [w.request_id, w.status]),
    );
    expect(byId.get(outcome.codeWaitId)).toBe("waiting_approval");
    expect(byId.get(outcome.overdueArrival)).toBe("not_arrived");
    expect(byId.get(outcome.overdueApproval)).toBe("expired");
    expect(JSON.stringify(outcome.listed)).not.toContain("884422");
  });

  it("lets an agent recover a lost send_mail request_id after user approval and rejects human callers", async () => {
    const outcome = await withDb(async (db) => {
      const clock = new FakeClock();
      insertUser(db, userRow({ created_at: clock.now() }));
      const agent = agentRow({ name: "Muse-Recover" });
      insertAgent(db, agent);
      const key = "recover-key-0123456789";
      insertCredential(db, {
        id: newId(CredentialId),
        agent_id: agent.id,
        method: "key",
        key_hash: await sha256Hex(key),
        oauth_client_id: null,
        app_name: null,
        app_key: null,
        consent_hash: null,
        created_at: clock.now(),
      });
      const sessionToken = "session-recover-token";
      insertSession(db, {
        id: newId(SessionId),
        token_hash: await sha256Hex(sessionToken),
        device_name: "Browser",
        last_used_at: clock.now(),
        expires_at: clock.now() + 86_400_000,
      });
      const address = addressRow({ address: "bot@agent.example.com" });
      insertAddress(db, address);
      insertLedgerEntry(db, {
        id: newId(LedgerEntryId),
        agent_id: agent.id,
        address_id: address.id,
        service_id: null,
        source: "issued",
        registered_at: clock.now(),
      });

      const deps = {
        db,
        clock,
        rateLimiter: new RateLimiter(clock),
        operations: OPERATIONS,
        config: {
          address_domain: TEST_ADDRESS_DOMAIN,
          encryption_key: TEST_ENCRYPTION_KEY,
          emailSender: {
            send: () =>
              Promise.resolve({ kind: "sent" as const, message_id: "<m@ex>" }),
          },
        },
        waiter: new FakeWaiter(clock),
      };

      const callAgent = (operation: string, input: unknown) =>
        executeOperation(deps, {
          channel: "mcp",
          credential: { method: "key", key },
          operation,
          input,
        });
      const callUser = (operation: string, input: unknown) =>
        executeOperation(deps, {
          channel: "api",
          session_token: sessionToken,
          origin: "https://app.example",
          host_origin: "https://app.example",
          operation,
          input,
        });

      await callAgent("send_mail", {
        from_address_id: address.id,
        to: ["outside@example.org"],
        subject: "Recover me",
        body: "Body",
        request_key: "recover-send-0001",
      });
      await callUser("approve", { approval_id: onlyApprovalId(db) });

      // Agent forgot request_id -> calls list_my_waits -> recalls send_mail.
      const listed = await callAgent("list_my_waits", {});
      const recoveredId = waitsOf(listed)[0]?.request_id;
      const resumed = await callAgent("send_mail", { request_id: recoveredId });
      const userDenied = await callUser("list_my_waits", {});
      return { listed, resumed, userDenied };
    });

    expect(waitsOf(outcome.listed)[0]).toMatchObject({
      tool: "send_mail",
      status: "done",
    });
    expect(outcome.resumed).toMatchObject({
      kind: "result",
      result: { status: "ok", message_id: "A30" },
    });
    expect(outcome.userDenied).toMatchObject({
      kind: "result",
      result: { status: "not_available", message_id: "A18" },
    });
  });
});
