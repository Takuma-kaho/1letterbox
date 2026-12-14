// The common flow for calls that wait: waking, waiting again, timing out,
// and the work done outside the transaction.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { FakeClock } from "../../../test/helpers/clock";
import { withDb } from "../../../test/helpers/db";
import { agentRow, keyCredentialRow } from "../../../test/helpers/rows";
import { FakeWaiter } from "../../../test/helpers/waiter";
import { CALL_WAIT_MS } from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import { AddressId, WaitId, newId } from "../../shared/ids";
import type { OpResult, WakeKey } from "../../shared/types";
import { insertAgent, suspendAgent } from "../../store/agents";
import { insertCredential } from "../../store/agent-credentials";
import { listAuditLogsByAgent } from "../../store/audit-logs";
import type { Db } from "../../store/db";
import { findRequestKey } from "../../store/request-keys";
import { Waiters } from "../../store/waiters";
import { endWait, insertWait, type WaitRow } from "../../store/waits";
import type { OperationDefinition, Step } from "./operation";
import { RateLimiter } from "./rate-limiter";
import { storedResultOf } from "./stored-result";
import {
  executeOperation,
  type AnyOperation,
  type OperationCall,
  type OperationOutcome,
} from "./run-operation";

const KEY = "test-key-0123456789";
const MINUTE = 60_000;

type Input = { request_key: string; address_ids: AddressId[] };

/**
 * A test operation that waits until the test ends its wait, or until its
 * limit. Its wait listens on its own key and on each address it names.
 */
function waitingOperation(
  options: {
    limitMs?: number;
    finish?: (result: OpResult<unknown>) => Promise<OpResult<unknown>>;
    resume?: (wait: WaitRow, now: number) => Step<unknown>;
  } = {},
): AnyOperation {
  const limitMs = options.limitMs ?? 5 * MINUTE;
  const wakeOn = (waitId: WaitId, input: Input): WakeKey[] => [
    `wait:${waitId}`,
    ...input.address_ids.map((id): WakeKey => `address:${id}`),
  ];
  const op: OperationDefinition<Input, unknown> = {
    name: "get_code",
    actors: ["agent"],
    input: z.strictObject({
      request_key: z.string().min(8),
      address_ids: z.array(AddressId),
    }),
    writes: true,
    tier: () => 1,
    inScope: () => true,
    run(ctx, input) {
      if (ctx.actor.type !== "agent") throw new Error("Agents only.");
      const id = newId(WaitId);
      insertWait(ctx.db, {
        id,
        agent_id: ctx.actor.agent_id,
        tool: "get_code",
        input,
        status: "waiting_arrival",
        approval_id: null,
        result: null,
        started_at: ctx.now,
        expires_at: ctx.now + limitMs,
      });
      return {
        waiting: {
          wait_id: id,
          status: "waiting_arrival",
          wake_on: wakeOn(id, input),
          until: ctx.now + limitMs,
        },
      };
    },
    resume(ctx, wait) {
      if (options.resume !== undefined) return options.resume(wait, ctx.now);
      if (wait.status === "done") return storedResultOf(wait.result);
      if (ctx.now >= wait.expires_at)
        return { status: "not_arrived", message_id: "A03" };
      return {
        waiting: {
          wait_id: wait.id,
          status: "waiting_arrival",
          wake_on: [`wait:${wait.id}`],
          until: wait.expires_at,
        },
      };
    },
    ...(options.finish === undefined
      ? {}
      : {
          finish: (_config, result) =>
            options.finish?.(result) ?? Promise.resolve(result),
        }),
    storedResult: (result) => ({
      status: result.status,
      message_id: result.message_id,
    }),
  };
  return op;
}

async function setup(db: Db, operation: AnyOperation) {
  const clock = new FakeClock();
  const waiter = new FakeWaiter(clock);
  const agent = agentRow();
  insertAgent(db, agent);
  insertCredential(db, keyCredentialRow(agent.id, await sha256Hex(KEY)));
  const deps = {
    db,
    clock,
    rateLimiter: new RateLimiter(clock),
    operations: new Map([[operation.name, operation]]),
    config: {
      address_domain: "agent.example.com",
      encryption_key: TEST_ENCRYPTION_KEY,
    },
    waiter,
  };
  return {
    agent,
    clock,
    waiter,
    deps,
    call: (input: unknown) => executeOperation(deps, call(input)),
    logs: () =>
      listAuditLogsByAgent(db, agent.id, {
        since: null,
        before: null,
        limit: 10,
      }),
  };
}

function call(input: unknown): OperationCall {
  return {
    channel: "mcp",
    credential: { method: "key", key: KEY },
    operation: "get_code",
    input,
  };
}

/** The wait ID in the keys a call listens on. */
function waitIdOf(keys: readonly WakeKey[]): WaitId {
  const key = keys.find((k) => k.startsWith("wait:"));
  return WaitId.parse(key?.slice("wait:".length));
}

/** The request_id of a waiting result. Fails the test if there is none. */
function requestIdOf(outcome: OperationOutcome): WaitId {
  return WaitId.parse(
    outcome.kind === "result" ? outcome.result.request_id : null,
  );
}

function input(addressIds: AddressId[] = []): Input {
  return { request_key: "key-0001", address_ids: addressIds };
}

describe("executeOperation, calls that wait", () => {
  it("returns the result as soon as the wait is woken", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      t.waiter.onWait = (keys) => {
        const waitId = waitIdOf(keys);
        db.transaction(() =>
          endWait(db, waitId, "done", { status: "ok", message_id: "A23" }),
        );
        t.waiter.wake(`wait:${waitId}`);
      };
      const result = await t.call(input());
      return { result, waits: t.waiter.waits.length, logs: t.logs() };
    });
    expect(outcome.result).toEqual({
      kind: "result",
      result: { status: "ok", message_id: "A23" },
    });
    expect(outcome.waits).toBe(1);
    // Recorded once, with what the call returned.
    expect(outcome.logs.map((log) => log.result)).toEqual(["ok"]);
  });

  it("listens on every address it names, so mail to any of them wakes it", async () => {
    const [a, b] = [newId(AddressId), newId(AddressId)];
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      t.waiter.onWait = (keys) => {
        db.transaction(() =>
          endWait(db, waitIdOf(keys), "done", {
            status: "ok",
            message_id: "A23",
          }),
        );
        t.waiter.wake(`address:${b}`);
      };
      const result = await t.call(input([a, b]));
      return { result, keys: t.waiter.waits[0]?.keys };
    });
    expect(outcome.keys).toEqual(
      expect.arrayContaining([`address:${a}`, `address:${b}`]),
    );
    expect(outcome.result).toMatchObject({ result: { status: "ok" } });
  });

  it("waits again for the time left when a wake changed nothing", async () => {
    const waits = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      let wakes = 0;
      t.waiter.onWait = (keys) => {
        if (wakes > 0) return;
        wakes++;
        // A mail without a code: 10 seconds in, nothing to give yet.
        t.clock.advance(10_000);
        t.waiter.wake(`wait:${waitIdOf(keys)}`);
      };
      const result = await t.call(input());
      return { result, ms: t.waiter.waits.map((w) => w.ms) };
    });
    expect(waits.ms).toEqual([CALL_WAIT_MS, CALL_WAIT_MS - 10_000]);
    expect(waits.result).toMatchObject({
      result: { status: "waiting_arrival" },
    });
  });

  it("returns waiting with request_id after 30 seconds, and records that", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      const startedAt = t.clock.now();
      const result = await t.call(input());
      return {
        result,
        elapsed: t.clock.now() - startedAt,
        logs: t.logs(),
        stored: findRequestKey(db, t.agent.id, "key-0001"),
      };
    });
    expect(outcome.elapsed).toBe(CALL_WAIT_MS);
    const requestId = requestIdOf(outcome.result);
    expect(outcome.result).toEqual({
      kind: "result",
      result: {
        status: "waiting_arrival",
        request_id: requestId,
        retry_after: 1,
        message_id: "A01",
      },
    });
    expect(outcome.logs.map((log) => log.result)).toEqual(["waiting_arrival"]);
    // The request_key keeps the request_id, never more.
    expect(outcome.stored?.result).toEqual({
      status: "waiting_arrival",
      message_id: "A01",
      request_id: requestId,
    });
  });

  it("continues the same wait for a repeated request_key, without a new one", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      const first = await t.call(input());
      const second = await t.call(input());
      return { first, second, waits: t.waiter.waits };
    });
    const firstId = requestIdOf(outcome.first);
    expect(outcome.second).toMatchObject({
      result: {
        status: "waiting_arrival",
        request_id: firstId,
        message_id: "A14",
      },
    });
    // The repeat waited on the first call's wait.
    expect(outcome.waits.map((w) => w.keys[0])).toEqual([
      `wait:${firstId}`,
      `wait:${firstId}`,
    ]);
  });

  it("stops at the wait's own limit when it comes before 30 seconds", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation({ limitMs: 12_000 }));
      const result = await t.call(input());
      return { result, ms: t.waiter.waits.map((w) => w.ms) };
    });
    expect(outcome.ms).toEqual([12_000]);
    expect(outcome.result).toMatchObject({
      result: { status: "not_arrived", message_id: "A03" },
    });
  });

  it("fails instead of looping when a wait does not end at its limit", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(
        db,
        waitingOperation({
          limitMs: 1_000,
          resume: (wait) => ({
            waiting: {
              wait_id: wait.id,
              status: "waiting_arrival",
              wake_on: [],
              until: wait.expires_at,
            },
          }),
        }),
      );
      return t.call(input());
    });
    expect(outcome).toEqual({ kind: "failed" });
  });

  it("returns suspended, not the result, when the agent was stopped while it waited", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      t.waiter.onWait = (keys) => {
        db.transaction(() => {
          suspendAgent(db, t.agent.id, "anomaly");
          endWait(db, waitIdOf(keys), "done", {
            status: "ok",
            message_id: "A23",
          });
        });
        t.waiter.wake(`wait:${waitIdOf(keys)}`);
      };
      return t.call(input());
    });
    expect(outcome).toEqual({
      kind: "result",
      result: { status: "suspended", message_id: "A09" },
    });
  });

  it("does not hold a transaction while it waits, so other calls run", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, waitingOperation());
      let other: unknown = null;
      t.waiter.onWait = async () => {
        if (other !== null) return;
        other = "running";
        other = await t.call({ ...input(), request_key: "key-0002" });
      };
      await t.call(input());
      return other;
    });
    expect(outcome).toMatchObject({ result: { status: "waiting_arrival" } });
  });

  it("runs finish on the final result only, and never stores what it adds", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(
        db,
        waitingOperation({
          finish: (result) =>
            Promise.resolve({ ...result, data: { value: "secret" } }),
        }),
      );
      t.waiter.onWait = (keys) => {
        db.transaction(() =>
          endWait(db, waitIdOf(keys), "done", {
            status: "ok",
            message_id: "A23",
          }),
        );
        t.waiter.wake(keys[0] ?? `wait:${newId(WaitId)}`);
      };
      const result = await t.call(input());
      return { result, stored: findRequestKey(db, t.agent.id, "key-0001") };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "ok", data: { value: "secret" } },
    });
    expect(JSON.stringify(outcome.stored)).not.toContain("secret");
  });
});

describe("executeOperation, wakes from a call", () => {
  const key: WakeKey = `address:${newId(AddressId)}`;

  function wakingOperation(fail: boolean): AnyOperation {
    const op: OperationDefinition<{ request_key: string }, never> = {
      name: "pause_address",
      actors: ["agent"],
      input: z.strictObject({ request_key: z.string().min(8) }),
      writes: true,
      tier: () => 1,
      inScope: () => true,
      run(ctx) {
        ctx.wake(key);
        if (fail) throw new Error("Failed after asking to wake.");
        return { status: "ok", message_id: "A23" };
      },
      storedResult: (result) => result,
    };
    return op;
  }

  for (const fail of [false, true]) {
    it(
      fail
        ? "does not wake anyone when the transaction is not kept"
        : "wakes after the transaction is kept",
      async () => {
        const woken = await withDb(async (db) => {
          const t = await setup(db, wakingOperation(fail));
          // Real waiting, briefly, so the call can run while this listens.
          const waiters = new Waiters();
          const listening = waiters.waitFor([key], 200);
          await executeOperation(
            { ...t.deps, waiter: waiters },
            {
              ...call({ request_key: "key-0001" }),
              operation: "pause_address",
            },
          );
          return listening;
        });
        expect(woken).toBe(!fail);
      },
    );
  }
});
