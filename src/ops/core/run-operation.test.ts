import { MailView } from "../../store/mail-content";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { FakeClock } from "../../../test/helpers/clock";
import { withDb } from "../../../test/helpers/db";
import { FakeWaiter } from "../../../test/helpers/waiter";
import {
  agentRow,
  keyCredentialRow,
  oauthCredentialRow,
} from "../../../test/helpers/rows";
import { sha256Hex } from "../../shared/crypto";
import { CredentialId, SessionId, UserId, newId } from "../../shared/ids";
import type { AgentRow } from "../../store/agents";
import { findAgent, insertAgent } from "../../store/agents";
import { insertCredential } from "../../store/agent-credentials";
import { listAuditLogsByAgent } from "../../store/audit-logs";
import type { Db } from "../../store/db";
import { insertRequestKey } from "../../store/request-keys";
import { findSessionByTokenHash, insertSession } from "../../store/sessions";
import type { OperationDefinition, Tier } from "./operation";
import { RateLimiter } from "./rate-limiter";
import { OPERATIONS } from "./registry";
import {
  checkAgentCredential,
  executeOperation,
  runOperation,
  type AnyOperation,
  type OperationCall,
} from "./run-operation";

const KEY = "test-key-0123456789";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A test operation. Each field can be replaced to reach one branch of the flow. */
function testOperation(
  overrides: Partial<{ tier: Tier; inScope: boolean; run: () => never }> = {},
): AnyOperation {
  const op: OperationDefinition<
    { request_key: string; value: number },
    { value: number }
  > = {
    name: "change_permission",
    actors: ["agent", "user"],
    input: z.strictObject({
      request_key: z.string().min(8),
      value: z.number(),
    }),
    writes: true,
    tier: () => overrides.tier ?? 1,
    inScope: () => overrides.inScope ?? true,
    run:
      overrides.run ??
      ((_ctx, input) => ({
        status: "ok",
        data: { value: input.value },
        message_id: "A23",
      })),
    storedResult: (result) => result,
  };
  return op;
}

async function setup(
  options: { agent?: Partial<AgentRow>; operations?: AnyOperation[] } = {},
) {
  const clock = new FakeClock();
  const keyHash = await sha256Hex(KEY);
  const agent = agentRow(options.agent);
  const operations = new Map(
    (options.operations ?? [...OPERATIONS.values()]).map((op) => [op.name, op]),
  );
  return {
    clock,
    agent,
    seed(db: Db) {
      insertAgent(db, agent);
      insertCredential(db, keyCredentialRow(agent.id, keyHash));
      return {
        db,
        clock,
        rateLimiter: new RateLimiter(clock),
        operations,
        config: {
          address_domain: "agent.example.com",
          encryption_key: TEST_ENCRYPTION_KEY,
        },
        waiter: new FakeWaiter(clock),
      };
    },
  };
}

function mcpCall(operation: string, input: unknown, key = KEY): OperationCall {
  return {
    channel: "mcp",
    credential: { method: "key", key },
    operation,
    input,
  };
}

describe("executeOperation, step 1: who is calling", () => {
  it("refuses an unknown key without running anything", async () => {
    const t = await setup();
    const outcome = await withDb((db) =>
      executeOperation(t.seed(db), mcpCall("list_my_logs", {}, "wrong-key")),
    );
    expect(outcome).toEqual({ kind: "unauthorized" });
  });

  it("refuses an unknown OAuth connection", async () => {
    const t = await setup();
    const outcome = await withDb((db) =>
      executeOperation(t.seed(db), {
        channel: "mcp",
        credential: { method: "oauth", client_id: "unknown" },
        operation: "list_my_logs",
        input: {},
      }),
    );
    expect(outcome).toEqual({ kind: "unauthorized" });
  });

  it("accepts a known OAuth connection by its credential row", async () => {
    const t = await setup();
    const outcome = await withDb((db) => {
      const deps = t.seed(db);
      const row = {
        ...oauthCredentialRow(t.agent.id, "x"),
        oauth_client_id: null,
      };
      insertCredential(db, row);
      return executeOperation(deps, {
        channel: "mcp",
        credential: { method: "oauth", credential_id: row.id },
        operation: "list_my_logs",
        input: {},
      });
    });
    expect(outcome).toMatchObject({ kind: "result", result: { status: "ok" } });
  });

  it("refuses a key's credential row given as an OAuth connection", async () => {
    const t = await setup();
    const outcome = await withDb((db) => {
      const deps = t.seed(db);
      const keyRow = db.first(
        z.object({ id: CredentialId }),
        "SELECT id FROM agent_credentials WHERE agent_id = ? AND method = 'key'",
        t.agent.id,
      );
      if (keyRow === null) throw new Error("Expected a key.");
      return executeOperation(deps, {
        channel: "mcp",
        credential: { method: "oauth", credential_id: keyRow.id },
        operation: "list_my_logs",
        input: {},
      });
    });
    expect(outcome).toEqual({ kind: "unauthorized" });
  });

  it("cuts off the agent's older OAuth connections when a newer one is first used", async () => {
    const t = await setup();
    const left = await withDb(async (db) => {
      t.seed(db);
      const older = {
        ...oauthCredentialRow(t.agent.id, "x"),
        oauth_client_id: null,
      };
      const newer = { ...older, id: newId(CredentialId) };
      insertCredential(db, older);
      insertCredential(db, newer);
      const ok = await checkAgentCredential(
        { db, clock: t.clock },
        { method: "oauth", credential_id: newer.id },
      );
      return {
        ok,
        ids: db
          .all(
            z.object({ id: z.string(), method: z.string() }),
            "SELECT id, method FROM agent_credentials WHERE agent_id = ?",
            t.agent.id,
          )
          .map((r) => r.method + (r.id === newer.id ? ":newer" : "")),
      };
    });
    expect(left.ok).toBe(true);
    expect(left.ids.sort()).toEqual(["key", "oauth:newer"]);
  });

  it("accepts an OAuth connection made before connections had their own row", async () => {
    const t = await setup();
    const outcome = await withDb((db) => {
      const deps = t.seed(db);
      insertCredential(db, oauthCredentialRow(t.agent.id, "client-1"));
      return executeOperation(deps, {
        channel: "mcp",
        credential: { method: "oauth", client_id: "client-1" },
        operation: "list_my_logs",
        input: {},
      });
    });
    expect(outcome).toMatchObject({ kind: "result", result: { status: "ok" } });
  });

  it("treats a revoked agent as unknown", async () => {
    const t = await setup({ agent: { status: "revoked", revoked_at: 1 } });
    const outcome = await withDb((db) =>
      executeOperation(t.seed(db), mcpCall("list_my_logs", {})),
    );
    expect(outcome).toEqual({ kind: "unauthorized" });
  });

  it("returns suspended for a suspended agent, and does not run or record the call", async () => {
    const t = await setup({
      agent: { status: "suspended", suspended_reason: "anomaly" },
    });
    const [outcome, logs] = await withDb(async (db) => {
      const result = await executeOperation(
        t.seed(db),
        mcpCall("list_my_logs", {}),
      );
      return [
        result,
        listAuditLogsByAgent(db, t.agent.id, {
          since: null,
          before: null,
          limit: 10,
        }),
      ] as const;
    });
    expect(outcome).toEqual({
      kind: "result",
      result: { status: "suspended", message_id: "A09" },
    });
    expect(logs).toEqual([]);
  });
});

describe("executeOperation, step 1 for the screen API", () => {
  const TOKEN = "session-token-0123456789";

  async function seedSession(db: Db, expiresAt: number) {
    const id = newId(SessionId);
    insertSession(db, {
      id,
      token_hash: await sha256Hex(TOKEN),
      device_name: "Test",
      last_used_at: 0,
      expires_at: expiresAt,
    });
    return id;
  }

  function apiCall(
    origin: string | null,
    token: string | null = TOKEN,
  ): OperationCall {
    return {
      channel: "api",
      session_token: token,
      origin,
      host_origin: "https://app.example",
      operation: "change_permission",
      input: { request_key: "key-0001", value: 1 },
    };
  }

  it("refuses a call from another site, even with a valid cookie", async () => {
    const t = await setup({ operations: [testOperation()] });
    const outcome = await withDb(async (db) => {
      const deps = t.seed(db);
      await seedSession(db, t.clock.now() + 1_000);
      return executeOperation(deps, apiCall("https://evil.example"));
    });
    expect(outcome).toEqual({ kind: "forbidden" });
  });

  it("refuses a call without a cookie, with an unknown cookie, or with an expired login", async () => {
    const t = await setup({ operations: [testOperation()] });
    const outcomes = await withDb(async (db) => {
      const deps = t.seed(db);
      await seedSession(db, t.clock.now());
      return [
        await executeOperation(deps, apiCall("https://app.example", null)),
        await executeOperation(
          deps,
          apiCall("https://app.example", "other-token"),
        ),
        await executeOperation(deps, apiCall("https://app.example")),
      ];
    });
    expect(outcomes).toEqual([
      { kind: "unauthorized" },
      { kind: "unauthorized" },
      { kind: "unauthorized" },
    ]);
  });

  it("lets a person run any tier, and moves the login expiry", async () => {
    const t = await setup({ operations: [testOperation({ tier: 3 })] });
    const [outcome, session] = await withDb(async (db) => {
      const deps = t.seed(db);
      await seedSession(db, t.clock.now() + 1_000);
      const result = await executeOperation(
        deps,
        apiCall("https://app.example"),
      );
      return [
        result,
        findSessionByTokenHash(db, await sha256Hex(TOKEN)),
      ] as const;
    });
    expect(outcome).toMatchObject({ kind: "result", result: { status: "ok" } });
    expect(session?.expires_at).toBe(t.clock.now() + 30 * 24 * 60 * 60 * 1000);
  });
});

describe("executeOperation, step 2: rate limit", () => {
  it("returns rate_limited with the seconds to wait after 60 calls in a minute, and does not record it", async () => {
    const t = await setup();
    const [outcome, logCount] = await withDb(async (db) => {
      const deps = t.seed(db);
      for (let i = 0; i < 60; i++)
        await executeOperation(deps, mcpCall("list_my_logs", { limit: 1 }));
      const result = await executeOperation(
        deps,
        mcpCall("list_my_logs", { limit: 1 }),
      );
      return [
        result,
        listAuditLogsByAgent(db, t.agent.id, {
          since: null,
          before: null,
          limit: 100,
        }).length,
      ] as const;
    });
    expect(outcome).toEqual({
      kind: "result",
      result: {
        status: "rate_limited",
        retry_after: 60,
        message_id: "A10",
        message_params: { seconds: 60 },
      },
    });
    expect(logCount).toBe(60);
  });
});

describe("executeOperation, step 3: input shape", () => {
  it("returns not_available for an operation that does not exist", async () => {
    const t = await setup();
    const outcome = await withDb((db) =>
      executeOperation(t.seed(db), mcpCall("delete_everything", {})),
    );
    expect(outcome).toMatchObject({
      result: { status: "not_available", message_id: "A18" },
    });
  });

  it("returns not_available when the caller is not allowed to call the operation", async () => {
    const t = await setup({
      operations: [{ ...testOperation(), actors: ["user"] }],
    });
    const outcome = await withDb((db) =>
      executeOperation(
        t.seed(db),
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      ),
    );
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });

  it("returns invalid_input with the first wrong field", async () => {
    const t = await setup({ operations: [testOperation()] });
    const outcome = await withDb((db) =>
      executeOperation(
        t.seed(db),
        mcpCall("change_permission", { request_key: "key-0001", value: "x" }),
      ),
    );
    expect(outcome).toEqual({
      kind: "result",
      result: {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "value" },
      },
    });
  });

  it("names the whole input when it is not an object", async () => {
    const t = await setup({ operations: [testOperation()] });
    const outcome = await withDb((db) =>
      executeOperation(t.seed(db), mcpCall("change_permission", "text")),
    );
    expect(outcome).toMatchObject({
      result: { message_params: { field: "input" } },
    });
  });
});

describe("executeOperation, step 4: request_key", () => {
  it("runs a write once for one request_key, and returns the first result again", async () => {
    let runs = 0;
    const op = testOperation();
    const counted: AnyOperation = {
      ...op,
      run: (ctx, input, prepared) => {
        runs++;
        return op.run(ctx, input, prepared);
      },
    };
    const t = await setup({ operations: [counted] });
    const [first, second] = await withDb(async (db) => {
      const deps = t.seed(db);
      return [
        await executeOperation(
          deps,
          mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
        ),
        await executeOperation(
          deps,
          mcpCall("change_permission", { request_key: "key-0001", value: 2 }),
        ),
      ] as const;
    });
    expect(runs).toBe(1);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ result: { data: { value: 1 } } });
  });

  it("runs again for a new request_key", async () => {
    const t = await setup({ operations: [testOperation()] });
    const second = await withDb(async (db) => {
      const deps = t.seed(db);
      await executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
      return executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0002", value: 2 }),
      );
    });
    expect(second).toMatchObject({ result: { data: { value: 2 } } });
  });
});

describe("executeOperation, step 4: a request_key used for another tool", () => {
  it("returns invalid_input for request_key instead of the other tool's result", async () => {
    const t = await setup({
      operations: [
        testOperation(),
        { ...testOperation(), name: "pause_address" },
      ],
    });
    const second = await withDb(async (db) => {
      const deps = t.seed(db);
      await executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
      return executeOperation(
        deps,
        mcpCall("pause_address", { request_key: "key-0001", value: 1 }),
      );
    });
    expect(second).toEqual({
      kind: "result",
      result: {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "request_key" },
      },
    });
  });
});

describe("executeOperation, steps 5 and 6: tier and scope", () => {
  it("does not run a tier 3 operation for an agent", async () => {
    const t = await setup({ operations: [testOperation({ tier: 3 })] });
    const outcome = await withDb((db) =>
      executeOperation(
        t.seed(db),
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      ),
    );
    expect(outcome).toMatchObject({
      result: { status: "not_available", message_id: "A18" },
    });
  });

  it("does not run a tier 2 operation for an agent yet", async () => {
    const t = await setup({ operations: [testOperation({ tier: 2 })] });
    const outcome = await withDb((db) =>
      executeOperation(
        t.seed(db),
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      ),
    );
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });

  it("returns not_found for something outside the caller's scope", async () => {
    const t = await setup({ operations: [testOperation({ inScope: false })] });
    const outcome = await withDb((db) =>
      executeOperation(
        t.seed(db),
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      ),
    );
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });
});

describe("executeOperation, prepared work", () => {
  it("passes what the operation prepared, with the setup values, to run", async () => {
    const base = testOperation();
    const op: OperationDefinition<{ request_key: string }, unknown, string> = {
      name: base.name,
      actors: base.actors,
      tier: () => 1,
      inScope: () => true,
      input: z.strictObject({ request_key: z.string().min(8) }),
      prepare: (config) => Promise.resolve(config.address_domain),
      run: (_ctx, _input, domain) => ({
        status: "ok",
        data: { domain },
        message_id: "A23",
      }),
      writes: true,
      storedResult: (result) => result,
    };
    const t = await setup({ operations: [op] });
    const outcome = await withDb((db) =>
      executeOperation(
        t.seed(db),
        mcpCall("change_permission", { request_key: "key-0001" }),
      ),
    );
    expect(outcome).toMatchObject({
      result: { status: "ok", data: { domain: "agent.example.com" } },
    });
  });
});

describe("executeOperation, steps 8 and 9: record and return", () => {
  it("records the call with its tool and result, and the agent's last use", async () => {
    const t = await setup();
    const [logs, agent] = await withDb(async (db) => {
      const deps = t.seed(db);
      await executeOperation(deps, mcpCall("list_my_logs", {}));
      return [
        listAuditLogsByAgent(db, t.agent.id, {
          since: null,
          before: null,
          limit: 10,
        }),
        findAgent(db, t.agent.id),
      ];
    });
    expect(logs).toMatchObject([
      {
        action: "tool_called",
        operation: "list_my_logs",
        result: "ok",
        actor: "agent",
      },
    ]);
    expect(agent?.last_used_at).toBe(t.clock.now());
  });

  it("records calls that end in an error too", async () => {
    const t = await setup({ operations: [testOperation({ inScope: false })] });
    const logs = await withDb(async (db) => {
      const deps = t.seed(db);
      await executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
      return listAuditLogsByAgent(db, t.agent.id, {
        since: null,
        before: null,
        limit: 10,
      });
    });
    expect(logs).toMatchObject([{ result: "not_found" }]);
  });
});

describe("executeOperation, unexpected errors", () => {
  it("returns failed, keeps no writes, and logs only the kind of error", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const t = await setup({
      operations: [
        testOperation({
          run: () => {
            throw new TypeError("secret mail text 123456");
          },
        }),
      ],
    });
    const [outcome, logs] = await withDb(async (db) => {
      const deps = t.seed(db);
      const result = await executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
      return [
        result,
        listAuditLogsByAgent(db, t.agent.id, {
          since: null,
          before: null,
          limit: 10,
        }),
      ] as const;
    });
    expect(outcome).toEqual({ kind: "failed" });
    expect(logs).toEqual([]);
    const written = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(written).toContain('"error_name":"TypeError"');
    expect(written).not.toContain("secret mail text");
    expect(written).not.toContain("123456");
  });
});

describe("executeOperation, broken definitions and stored data", () => {
  it("fails, without running, for a write operation whose input has no request_key", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const op: AnyOperation = {
      ...testOperation(),
      input: z.strictObject({ value: z.number() }),
    };
    const t = await setup({ operations: [op] });
    const outcome = await withDb((db) =>
      executeOperation(t.seed(db), mcpCall("change_permission", { value: 1 })),
    );
    expect(outcome).toEqual({ kind: "failed" });
  });

  it("fails for a stored result in an unknown shape", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const t = await setup({ operations: [testOperation()] });
    const outcome = await withDb((db) => {
      const deps = t.seed(db);
      insertRequestKey(db, {
        agent_id: t.agent.id,
        request_key: "key-0001",
        operation: "change_permission",
        result: { status: "made_up" },
        created_at: 0,
      });
      return executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
    });
    expect(outcome).toEqual({ kind: "failed" });
  });

  it("returns a stored result that kept no data", async () => {
    const op = testOperation();
    const t = await setup({
      operations: [
        {
          ...op,
          writes: true,
          storedResult: (r) => ({ status: r.status, message_id: r.message_id }),
        },
      ],
    });
    const second = await withDb(async (db) => {
      const deps = t.seed(db);
      await executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
      return executeOperation(
        deps,
        mcpCall("change_permission", { request_key: "key-0001", value: 1 }),
      );
    });
    expect(second).toEqual({
      kind: "result",
      result: { status: "ok", message_id: "A23" },
    });
  });
});

describe("runOperation", () => {
  it("sends the call to the data store, where the common flow runs", async () => {
    const outcome = await runOperation(
      env,
      mcpCall("list_my_logs", {}, "no-such-key"),
    );
    expect(outcome).toEqual({ kind: "unauthorized" });
  });
});

it("passes the deployment's own limits into the transaction", async () => {
  const check = vi.fn();
  const op = {
    ...testOperation(),
    run: (ctx: import("./operation").OperationContext) => {
      check(ctx.limits);
      return { status: "ok", message_id: "A23" } as const;
    },
  };
  const t = await setup({ operations: [op] });
  await withDb(async (db) => {
    const deps = t.seed(db);
    await executeOperation(
      deps,
      mcpCall(op.name, { request_key: "first-key", value: 1 }),
    );
    expect(check).toHaveBeenCalledWith({ edition: "self-hosted" });
    const limits = {
      edition: "hosted",
      limits: {
        version: 1,
        effective_at: 1,
        plan: "free",
        agents: 1,
        addresses: 2,
        addresses_per_agent: 3,
        monthly_dedicated_sends: 0,
        personal_connections: 1,
        retention_days: 1,
        storage_bytes: null,
      },
    } as const;
    await executeOperation(
      { ...deps, config: { ...deps.config, limits } },
      mcpCall(op.name, { request_key: "second-key", value: 1 }),
    );
    expect(check).toHaveBeenLastCalledWith(limits);
  });
});

it.each(["account", "credential", "active"])(
  "SEC16 rechecks hosted %s after waiting for approval",
  async (mode) => {
    const t = await setup({
      operations: [{ ...testOperation({ tier: 2 }), approvable: true }],
    });
    const result = await withDb((db) => {
      // This operation only needs an empty per-call mail view.
      const view = new MailView({
        owner: newId(UserId),
        version: 1,
        senderTag: vi.fn(),
        seal: vi.fn(),
        open: vi.fn(),
        file: vi.fn(),
      });
      const deps = t.seed(Object.assign(db, { mail: view }));
      deps.waiter.onWait = () => {
        if (mode === "credential") db.run("DELETE FROM agent_credentials");
      };
      return executeOperation(
        { ...deps, active: () => Promise.resolve(mode !== "account") },
        mcpCall("change_permission", { request_key: "hosted-check", value: 1 }),
      );
    });
    expect(result).toMatchObject({
      result: { status: mode === "active" ? "waiting_approval" : "suspended" },
    });
  },
);
