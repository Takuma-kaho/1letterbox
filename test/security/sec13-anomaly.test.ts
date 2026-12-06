// SEC13: an agent that behaves unusually is stopped. The call that goes over
// a limit does nothing, and what the agent waits for the user on is cancelled.
// See docs/04_design/02_internal/03_processing_logic.md「10. おかしな動きの検知」
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ANOMALY_CODE_CALLS,
  ANOMALY_REJECTIONS,
} from "../../src/shared/config";
import { findAgent } from "../../src/store/agents";
import type { Db } from "../../src/store/db";
import {
  approvableOperation,
  approvalHarness,
  ownAddress,
  requestIdOf,
} from "../helpers/approvals";
import { codeSetup } from "../helpers/codes";
import { withDb } from "../helpers/db";
import { fakeNotifier } from "../helpers/notifier";
import type { Notice } from "../../src/shared/notice";

const Count = z.object({ n: z.number().int() });

function count(db: Db, query: string): number {
  return db.first(Count, query)?.n ?? 0;
}

describe("SEC13 an agent that asks for codes too often is stopped", () => {
  it("SEC13 stops the agent on the call that goes over, and that call does nothing", async () => {
    const outcome = await withCodes(async (db, t) => {
      for (let i = 0; i < ANOMALY_CODE_CALLS.count; i++) await t.getCode();
      const waitsBefore = count(db, "SELECT COUNT(*) AS n FROM waits");
      const over = await t.getCode();
      return {
        over,
        agent: findAgent(db, t.agent.id),
        waitsBefore,
        waitsAfter: count(db, "SELECT COUNT(*) AS n FROM waits"),
        logs: db.all(
          z.object({
            actor: z.string(),
            action: z.string(),
            result: z.string(),
          }),
          "SELECT actor, action, result FROM audit_logs WHERE action = 'agent_suspended'",
        ),
        next: await t.getCode(),
      };
    });
    expect(outcome.over).toEqual({
      kind: "result",
      result: { status: "suspended", message_id: "A09" },
    });
    expect(outcome.agent?.status).toBe("suspended");
    expect(outcome.agent?.suspended_reason).toBe("anomaly");
    expect(outcome.waitsAfter).toBe(outcome.waitsBefore);
    expect(outcome.logs).toEqual([
      { actor: "system", action: "agent_suspended", result: "anomaly" },
    ]);
    expect(outcome.next).toMatchObject({ result: { status: "suspended" } });
  });

  it("SEC13 does not count calls again with request_id or the same request_key", async () => {
    const outcome = await withCodes(async (db, t) => {
      const first = await t.agentCall("get_code", {
        service: "Example",
        request_key: "key-same",
      });
      const requestId = requestIdOf(first);
      for (let i = 0; i < ANOMALY_CODE_CALLS.count + 1; i++) {
        await t.agentCall("get_code", { request_id: requestId });
        await t.agentCall("get_code", {
          service: "Example",
          request_key: "key-same",
        });
      }
      return findAgent(db, t.agent.id)?.status;
    });
    expect(outcome).toBe("active");
  });

  it("SEC13 counts only calls within the window", async () => {
    const outcome = await withCodes(async (db, t) => {
      for (let i = 0; i < ANOMALY_CODE_CALLS.count; i++) await t.getCode();
      t.clock.advance(ANOMALY_CODE_CALLS.window_ms);
      await t.getCode();
      return findAgent(db, t.agent.id)?.status;
    });
    expect(outcome).toBe("active");
  });
});

describe("SEC13 an agent whose requests the user keeps rejecting is stopped", () => {
  it("SEC13 stops the agent on its next call and cancels what is still waiting", async () => {
    const outcome = await withApprovals(async (db, t) => {
      const ask = (key: string) =>
        t.agentCall("register_service", {
          request_key: key,
          address_id: t.addressId,
        });
      const open = requestIdOf(await ask("key-open"));
      for (let i = 0; i <= ANOMALY_REJECTIONS.count; i++) {
        await ask(`key-reject-${i}`);
        const pending = db.all(
          z.object({ id: z.string() }),
          "SELECT id FROM approval_requests WHERE status = 'pending' ORDER BY created_at DESC, id LIMIT 1",
        );
        await t.userCall("reject", { approval_id: pending[0]?.id });
      }
      const activeAfterRejections = findAgent(db, t.agent.id)?.status;
      const next = await t.agentCall("register_service", {
        request_key: "key-next",
        address_id: t.addressId,
      });
      return {
        activeAfterRejections,
        next,
        agent: findAgent(db, t.agent.id)?.status,
        statuses: db.all(
          z.object({ status: z.string(), n: z.number().int() }),
          "SELECT status, COUNT(*) AS n FROM approval_requests GROUP BY status ORDER BY status",
        ),
        openWait: db.first(
          z.object({ status: z.string() }),
          "SELECT status FROM waits WHERE id = ?",
          open,
        )?.status,
        runs: t.state.runs,
        notices: t.notices.map((n) => n.kind),
        agentId: t.agent.id,
        lastNotice: t.notices.at(-1),
      };
    });
    expect(outcome.activeAfterRejections).toBe("active");
    expect(outcome.next).toMatchObject({ result: { status: "suspended" } });
    expect(outcome.agent).toBe("suspended");
    expect(outcome.statuses).toEqual([
      { status: "cancelled", n: 1 },
      { status: "rejected", n: ANOMALY_REJECTIONS.count + 1 },
    ]);
    expect(outcome.openWait).toBe("cancelled");
    expect(outcome.runs).toBe(0);
    // One notice per request the agent made, none for the call that was
    // undone, and then the stop (N06).
    expect(outcome.notices).toEqual([
      ...Array<string>(ANOMALY_REJECTIONS.count + 2).fill("approval_request"),
      "agent_suspended",
    ]);
    expect(outcome.lastNotice).toEqual({
      kind: "agent_suspended",
      agent_id: outcome.agentId,
      reason: "anomaly",
    });
  });
});

async function withCodes<T>(
  fn: (db: Db, t: Awaited<ReturnType<typeof codeSetup>>) => Promise<T>,
): Promise<T> {
  return withDb(async (db) => fn(db, await codeSetup(db)));
}

async function withApprovals<T>(
  fn: (
    db: Db,
    t: Awaited<ReturnType<typeof approvalHarness>> & {
      addressId: ReturnType<typeof ownAddress>;
      state: { runs: number };
      notices: Notice[];
    },
  ) => Promise<T>,
): Promise<T> {
  return withDb(async (db) => {
    const { op, state } = approvableOperation();
    const { notifier, notices } = fakeNotifier();
    const h = await approvalHarness(db, [op], undefined, undefined, {
      notifier,
    });
    return fn(db, {
      ...h,
      addressId: ownAddress(db, h.agent.id),
      state,
      notices,
    });
  });
}
