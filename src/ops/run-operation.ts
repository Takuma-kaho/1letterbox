// The common request flow. Every call from MCP and the screen API goes
// through it, so neither can skip a check.
//
// runOperation runs in the Worker and sends the call to the data store.
// executeOperation runs inside the data store and does the steps:
//   1 who is calling, 2 rate limit, 3 input shape, 4 repeated request_key,
//   5 tier, 6 scope, 7 run, 8 record, 9 return.
// Work an operation must wait for is prepared between steps 2 and 3.
// Steps 3 to 8 run in one transaction, so a failed call leaves nothing behind.
// Calls stopped at steps 1 and 2 are not recorded, so a flood of refused
// calls does not fill the audit log.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import type { z } from "zod";
import type { Clock } from "../shared/clock";
import {
  ERROR_STATUSES,
  RESULT_STATUSES,
  type OpStatus,
  type ToolName,
} from "../shared/codes";
import {
  API_CALLS_PER_MINUTE,
  MCP_CALLS_PER_MINUTE,
  SESSION_TTL_MS,
} from "../shared/config";
import { AuditLogId, newId } from "../shared/ids";
import { errorNameOf, logEvent } from "../shared/logger";
import { AGENT_MESSAGES, type AgentMessageId } from "../shared/messages";
import type { OpResult } from "../shared/types";
import { touchAgent } from "../store/agents";
import { insertAuditLog } from "../store/audit-logs";
import { getDataStore } from "../store/data-store";
import type { Db } from "../store/db";
import { findRequestKey, insertRequestKey } from "../store/request-keys";
import { touchSession } from "../store/sessions";
import { authenticate, hashCallSecret } from "./authenticate";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "./operation";
import type { RateLimiter } from "./rate-limiter";

/** How an agent connected: with a key, or with an OAuth connection. */
export type McpCredential =
  { method: "key"; key: string } | { method: "oauth"; client_id: string };

/** A call as an entry received it. The input has not been checked yet. */
export type OperationCall =
  | {
      channel: "mcp";
      credential: McpCredential;
      operation: string;
      input: unknown;
    }
  | {
      channel: "api";
      /** The login cookie value, if any. */
      session_token: string | null;
      /** The Origin header of the request, and the origin the app is served from. */
      origin: string | null;
      host_origin: string;
      operation: string;
      input: unknown;
    };

/**
 * What the entry gets back. Only "result" is answered as a tool or API
 * result. The others are answered at the HTTP level, with nothing about the
 * inside of the app.
 */
export type OperationOutcome =
  | { kind: "result"; result: OpResult<unknown> }
  /** No valid connection or login. */
  | { kind: "unauthorized" }
  /** A screen API call made by another site. */
  | { kind: "forbidden" }
  /** An error that was not expected. Only its kind was logged. */
  | { kind: "failed" };

// Definitions differ in their input and output types, so the registry holds
// them with those types widened to unknown.
export type AnyOperation = OperationDefinition<unknown, unknown, unknown>;
export type OperationRegistry = ReadonlyMap<string, AnyOperation>;

export type ExecutorDeps = {
  db: Db;
  clock: Clock;
  rateLimiter: RateLimiter;
  operations: OperationRegistry;
  config: OperationConfig;
};

/** Send a call to the data store, where the common flow runs. */
export function runOperation(
  env: Env,
  call: OperationCall,
): Promise<OperationOutcome> {
  return getDataStore(env).execute(call);
}

/**
 * Whether an MCP credential belongs to an agent that is not revoked. Entries
 * use it to answer 401 before anything else. A suspended agent passes, so
 * its calls get `suspended` as a tool result.
 */
export function verifyAgentCredential(
  env: Env,
  credential: McpCredential,
): Promise<boolean> {
  return getDataStore(env).verify(credential);
}

/** verifyAgentCredential, inside the data store. */
export async function checkAgentCredential(
  deps: Pick<ExecutorDeps, "db" | "clock">,
  credential: McpCredential,
): Promise<boolean> {
  const call: OperationCall = {
    channel: "mcp",
    credential,
    operation: "",
    input: null,
  };
  const secretHash = await hashCallSecret(call);
  return (
    authenticate(deps.db, call, secretHash, deps.clock.now()).kind === "agent"
  );
}

/** Run a call through the common flow. Runs inside the data store. */
export async function executeOperation(
  deps: ExecutorDeps,
  call: OperationCall,
): Promise<OperationOutcome> {
  const startedAt = deps.clock.now();
  const operation = deps.operations.get(call.operation);
  const toolName: ToolName | undefined = operation?.name;
  try {
    const secretHash = await hashCallSecret(call);
    const now = deps.clock.now();

    // 1. Who is calling.
    const auth = authenticate(deps.db, call, secretHash, now);
    if (auth.kind === "unauthorized" || auth.kind === "forbidden")
      return { kind: auth.kind };
    if (auth.kind === "agent" && auth.agent.status === "suspended") {
      return finish({ status: "suspended", message_id: "A09" });
    }

    // 2. Rate limit, per connection or per login.
    const [rateKey, limit] =
      auth.kind === "agent"
        ? [auth.actor.credential_id, MCP_CALLS_PER_MINUTE]
        : [auth.actor.session_id, API_CALLS_PER_MINUTE];
    const waitSeconds = deps.rateLimiter.take(rateKey, limit);
    if (waitSeconds > 0) {
      return finish({
        status: "rate_limited",
        retry_after: waitSeconds,
        message_id: "A10",
        message_params: { seconds: waitSeconds },
      });
    }

    const prepared = await operation?.prepare?.(deps.config);
    const ctx: OperationContext = { db: deps.db, actor: auth.actor, now };
    const result = deps.db.transaction(() => {
      const outcome = runChecked(ctx, operation, call.input, prepared);
      // 8. Record.
      if (ctx.actor.type === "agent") {
        insertAuditLog(deps.db, {
          id: newId(AuditLogId),
          at: now,
          actor: "agent",
          agent_id: ctx.actor.agent_id,
          action: "tool_called",
          operation: toolName ?? null,
          result: outcome.status,
          target_id: null,
        });
        touchAgent(deps.db, ctx.actor.agent_id, now);
      } else {
        touchSession(deps.db, ctx.actor.session_id, now, now + SESSION_TTL_MS);
      }
      return outcome;
    });
    return finish(result);
  } catch (error) {
    logEvent("operation_failed", {
      ...(toolName === undefined ? {} : { operation: toolName }),
      error_name: errorNameOf(error),
      elapsed_ms: deps.clock.now() - startedAt,
    });
    return { kind: "failed" };
  }

  function finish(result: OpResult<unknown>): OperationOutcome {
    logEvent("operation_finished", {
      ...(toolName === undefined ? {} : { operation: toolName }),
      status: result.status,
      elapsed_ms: deps.clock.now() - startedAt,
    });
    return { kind: "result", result };
  }
}

/** Steps 3 to 7. Runs inside the transaction. */
function runChecked(
  ctx: OperationContext,
  operation: AnyOperation | undefined,
  rawInput: unknown,
  prepared: unknown,
): OpResult<unknown> {
  if (operation === undefined || !operation.actors.includes(ctx.actor.type)) {
    return { status: "not_available", message_id: "A18" };
  }

  // 3. Input shape.
  const parsed = parseInput(operation.input, rawInput);
  if (!parsed.success) {
    return {
      status: "invalid_input",
      message_id: "A08",
      message_params: { field: parsed.field },
    };
  }
  const input: unknown = parsed.data;

  // 4. A repeated request_key gets the first result, without running again.
  const requestKey =
    operation.writes && ctx.actor.type === "agent" ? requestKeyOf(input) : null;
  if (requestKey !== null && ctx.actor.type === "agent") {
    const stored = findRequestKey(ctx.db, ctx.actor.agent_id, requestKey);
    // A key already used for another tool is a mistake by the agent. Its
    // result belongs to the other tool, so it is not returned.
    if (stored !== null && stored.operation !== operation.name) {
      return {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "request_key" },
      };
    }
    if (stored !== null) return storedResultOf(stored.result);
  }

  // 5. Tier. A person may run every tier.
  if (ctx.actor.type === "agent") {
    const tier = operation.tier(ctx, input);
    // TODO(#15): run tier 2 operations through an approval.
    if (tier !== 1) return { status: "not_available", message_id: "A18" };
  }

  // 6. Scope. Things outside it look the same as things that do not exist.
  if (!operation.inScope(ctx, input))
    return { status: "not_found", message_id: "A07" };

  // 7. Run.
  const result = operation.run(ctx, input, prepared);
  if (requestKey !== null && ctx.actor.type === "agent" && operation.writes) {
    insertRequestKey(ctx.db, {
      agent_id: ctx.actor.agent_id,
      request_key: requestKey,
      operation: operation.name,
      result: operation.storedResult(result),
      created_at: ctx.now,
    });
  }
  return result;
}

function parseInput(
  schema: z.ZodType,
  input: unknown,
): { success: true; data: unknown } | { success: false; field: string } {
  const parsed = schema.safeParse(input ?? {});
  if (parsed.success) return { success: true, data: parsed.data };
  const path = parsed.error.issues[0]?.path ?? [];
  return {
    success: false,
    field: path.length === 0 ? "input" : path.map(String).join("."),
  };
}

/**
 * The request_key of a checked write input. A write operation whose input has
 * no request_key is a bug, so it fails instead of running without the check.
 */
function requestKeyOf(input: unknown): string {
  if (
    typeof input === "object" &&
    input !== null &&
    "request_key" in input &&
    typeof input.request_key === "string"
  ) {
    return input.request_key;
  }
  throw new Error("A write operation has no request_key in its input.");
}

/** A stored result as it was kept. It was written by this code, so only its shape is checked. */
function storedResultOf(value: unknown): OpResult<unknown> {
  if (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    "message_id" in value
  ) {
    const { status, message_id } = value;
    const data = "data" in value ? value.data : undefined;
    if (isStatus(status) && isMessageId(message_id)) {
      return data === undefined
        ? { status, message_id }
        : { status, message_id, data };
    }
  }
  throw new Error("A stored result has an unknown shape.");
}

function isStatus(value: unknown): value is OpStatus {
  return [...RESULT_STATUSES, ...ERROR_STATUSES].some(
    (status) => status === value,
  );
}

function isMessageId(value: unknown): value is AgentMessageId {
  return typeof value === "string" && Object.hasOwn(AGENT_MESSAGES, value);
}
