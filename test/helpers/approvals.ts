// An agent and a logged-in user on one store, with approve and reject wired
// to the given operations, for tests of approvals through the common flow.
import { z } from "zod";
import { TEST_ENCRYPTION_KEY } from "./executor";
import { decisionOperations } from "../../src/ops/approvals/approve";
import { RequestKey } from "../../src/ops/core/inputs";
import type {
  OperationConfig,
  OperationDefinition,
} from "../../src/ops/core/operation";
import { RateLimiter } from "../../src/ops/core/rate-limiter";
import {
  executeOperation,
  type AnyOperation,
  type OperationOutcome,
} from "../../src/ops/core/run-operation";
import { sha256Hex } from "../../src/shared/crypto";
import {
  AddressId,
  AgentId,
  ApprovalId,
  LedgerEntryId,
  SessionId,
  WaitId,
  newId,
  randomPart,
} from "../../src/shared/ids";
import {
  findAddress,
  insertAddress,
  isAddressOwner,
} from "../../src/store/addresses";
import { insertLedgerEntry } from "../../src/store/ledger-entries";
import { insertAgent, type AgentRow } from "../../src/store/agents";
import { insertCredential } from "../../src/store/agent-credentials";
import type { Db } from "../../src/store/db";
import { insertSession } from "../../src/store/sessions";
import { FakeClock } from "./clock";
import { addressRow, agentRow, keyCredentialRow } from "./rows";
import { FakeWaiter } from "./waiter";

const ORIGIN = "https://app.example";

export async function approvalHarness(
  db: Db,
  operations: AnyOperation[],
  agent: AgentRow = agentRow(),
  encryptionKey: string = TEST_ENCRYPTION_KEY,
  /** More settings, such as a sender stub. */
  config: Partial<OperationConfig> = {},
) {
  const clock = new FakeClock();
  const waiter = new FakeWaiter(clock);
  const key = `key-${randomPart(16)}`;
  insertAgent(db, agent);
  insertCredential(db, keyCredentialRow(agent.id, await sha256Hex(key)));
  const token = randomPart(32);
  insertSession(db, {
    id: newId(SessionId),
    token_hash: await sha256Hex(token),
    device_name: "Test",
    last_used_at: 0,
    expires_at: Number.MAX_SAFE_INTEGER,
  });
  const registry = new Map<string, AnyOperation>();
  for (const op of [
    ...operations,
    ...decisionOperations((name) => registry.get(name)),
  ])
    registry.set(op.name, op);
  const deps = {
    db,
    clock,
    rateLimiter: new RateLimiter(clock),
    operations: registry,
    config: {
      address_domain: "agent.example.com",
      encryption_key: encryptionKey,
      ...config,
    },
    waiter,
  };
  return {
    agent,
    clock,
    waiter,
    deps,
    /** The screen login, as the entry passes it with each call. */
    login: {
      channel: "api",
      session_token: token,
      origin: ORIGIN,
      host_origin: ORIGIN,
    } as const,
    /** Call a tool as the agent. */
    agentCall: (
      operation: string,
      input: unknown,
      as: string = key,
    ): Promise<OperationOutcome> =>
      executeOperation(deps, {
        channel: "mcp",
        credential: { method: "key", key: as },
        operation,
        input,
      }),
    /** Call an operation as the logged-in user, from the app's own site. */
    userCall: (operation: string, input: unknown): Promise<OperationOutcome> =>
      executeOperation(deps, {
        channel: "api",
        session_token: token,
        origin: ORIGIN,
        host_origin: ORIGIN,
        operation,
        input,
      }),
  };
}

/** The request_id of a waiting result. Fails the test if there is none. */
export function requestIdOf(outcome: OperationOutcome): WaitId {
  return WaitId.parse(
    outcome.kind === "result" ? outcome.result.request_id : null,
  );
}

/** The ID of the only pending approval request. */
export function onlyApprovalId(db: Db): ApprovalId {
  const rows = db.all(
    z.object({ id: ApprovalId }),
    "SELECT id FROM approval_requests WHERE status = 'pending'",
  );
  if (rows.length !== 1 || rows[0] === undefined)
    throw new Error(`Expected one pending approval, found ${rows.length}.`);
  return rows[0].id;
}

/**
 * A tier 2 operation that this version lets agents ask approval for. It
 * touches one of the agent's active addresses. `runs` counts how often it ran.
 */
export function approvableOperation() {
  const state = { runs: 0 };
  const op: OperationDefinition<
    { request_key: string; address_id: AddressId },
    { address_id: AddressId }
  > = {
    name: "register_service",
    actors: ["agent"],
    approvable: true,
    recall: true,
    input: z.strictObject({ request_key: RequestKey, address_id: AddressId }),
    writes: true,
    tier: () => 2,
    inScope: (ctx, input) =>
      ctx.actor.type === "agent" &&
      isAddressOwner(ctx.db, ctx.actor.agent_id, input.address_id) &&
      findAddress(ctx.db, input.address_id)?.status === "active",
    run(_ctx, input) {
      state.runs++;
      return {
        status: "ok",
        data: { address_id: input.address_id },
        message_id: "A23",
      };
    },
    storedResult: (result) => result,
  };
  return { op, state };
}

/** Give the agent an active dedicated address of its own. */
export function ownAddress(db: Db, agentId: AgentId): AddressId {
  const address = addressRow({
    address: `${randomPart(10)}@agent.example.com`,
  });
  insertAddress(db, address);
  insertLedgerEntry(db, {
    id: newId(LedgerEntryId),
    agent_id: agentId,
    address_id: address.id,
    service_id: null,
    source: "issued",
    registered_at: 1_000,
  });
  return address.id;
}
