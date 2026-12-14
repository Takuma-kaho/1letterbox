// Run calls through the real common flow, against a new data store.
import { sha256Hex } from "../../src/shared/crypto";
import { RateLimiter } from "../../src/ops/core/rate-limiter";
import { OPERATIONS } from "../../src/ops/core/registry";
import {
  executeOperation,
  type OperationOutcome,
} from "../../src/ops/core/run-operation";
import { insertAgent, type AgentRow } from "../../src/store/agents";
import { insertCredential } from "../../src/store/agent-credentials";
import type { Db } from "../../src/store/db";
import { FakeClock } from "./clock";
import { agentRow, keyCredentialRow } from "./rows";
import { FakeWaiter } from "./waiter";

export const TEST_KEY = "test-key-0123456789";
export const TEST_ADDRESS_DOMAIN = "agent.example.com";
/** 32 zero bytes, the same test key as in vitest.config.ts. A test value only. */
export const TEST_ENCRYPTION_KEY =
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

/** Add an agent that connects with TEST_KEY, and return a function that calls tools as it. */
export async function agentCaller(
  db: Db,
  agent: AgentRow = agentRow(),
  key = TEST_KEY,
) {
  const clock = new FakeClock();
  insertAgent(db, agent);
  insertCredential(db, keyCredentialRow(agent.id, await sha256Hex(key)));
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
  return {
    agent,
    clock,
    call: (operation: string, input: unknown = {}): Promise<OperationOutcome> =>
      executeOperation(deps, {
        channel: "mcp",
        credential: { method: "key", key },
        operation,
        input,
      }),
  };
}
