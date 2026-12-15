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
//
// A call that has to wait (for a code, or for the user) cannot wait inside a
// transaction. Its first transaction keeps what it made (the wait, the
// approval request) and returns Waiting. The call then waits outside, up to
// CALL_WAIT_MS in all, and looks at the wait again in a new transaction each
// time it is woken. It is recorded in the transaction that decides what the
// call returns.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」 and
// docs/04_design/01_external/06_data_exchange.md「3-6. 待つときの流れ」
import type { z } from "zod";
import type { Clock } from "../../shared/clock";
import {
  isToolName,
  type OperationName,
  type WaitStatus,
} from "../../shared/codes";
import {
  API_CALLS_PER_MINUTE,
  CALL_WAIT_MS,
  MCP_CALLS_PER_MINUTE,
  RETRY_AFTER_SECONDS,
  SESSION_TTL_MS,
} from "../../shared/config";
import { AuditLogId, WaitId, newId, type CredentialId } from "../../shared/ids";
import { errorNameOf, logEvent } from "../../shared/logger";
import type { Notice } from "../../shared/notice";
import type { OpResult, WakeKey, Waiter } from "../../shared/types";
import { findAgent, touchAgent } from "../../store/agents";
import { insertAuditLog } from "../../store/audit-logs";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import { findRequestKey, insertRequestKey } from "../../store/request-keys";
import { touchSession } from "../../store/sessions";
import { deleteOlderOauthCredentials } from "../../store/agent-credentials";
import { findWait } from "../../store/waits";
import { isOverLimits, suspendForAnomaly } from "../agents/anomaly";
import { requestApproval, resumeApprovalWait } from "../approvals/approvals";
import { authenticate, hashCallSecret } from "../auth/authenticate";
import {
  isWaiting,
  type AgentActor,
  type OperationConfig,
  type OperationContext,
  type OperationDefinition,
  type Step,
  type StoredResult,
  type UserActor,
  type Waiting,
} from "./operation";
import type { RateLimiter } from "./rate-limiter";
import { prepareHostedMail, sameConnection } from "./hosted-mail";
import { storedResultOf } from "./stored-result";

/**
 * How an agent connected: with a key, or with an OAuth connection. An OAuth
 * connection names its credential row; one made before that names its client.
 */
export type McpCredential =
  | { method: "key"; key: string }
  | { method: "oauth"; credential_id: CredentialId }
  | { method: "oauth"; client_id: string };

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
  active?: () => Promise<boolean>;
  db: Db;
  clock: Clock;
  rateLimiter: RateLimiter;
  operations: OperationRegistry;
  config: OperationConfig;
  /** Where calls wait. Tests pass one that moves a fake clock instead. */
  waiter: Waiter;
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
 * its calls get `suspended` as a tool result. A valid OAuth connection cuts
 * off its agent's older ones here (see connect-agent.ts).
 */
export function verifyAgentCredential(
  env: Env,
  credential: McpCredential,
  phase: "exchange" | "use" = "use",
): Promise<boolean> {
  return getDataStore(env).verify(credential, phase);
}

/** verifyAgentCredential, inside the data store. */
export async function checkAgentCredential(
  deps: Pick<ExecutorDeps, "db" | "clock">,
  credential: McpCredential,
  phase: "exchange" | "use" = "use",
  onRetired?: () => Promise<void>,
): Promise<boolean> {
  const call: OperationCall = {
    channel: "mcp",
    credential,
    operation: "",
    input: null,
  };
  const secretHash = await hashCallSecret(call);
  const auth = authenticate(deps.db, call, secretHash, deps.clock.now());
  if (auth.kind !== "agent") return false;
  // The first use of a reconnected agent's new OAuth connection cuts off its
  // older ones: only now is the app sure to hold the new tokens.
  if (
    phase === "use" &&
    "credential_id" in credential &&
    deleteOlderOauthCredentials(
      deps.db,
      auth.agent.id,
      auth.actor.credential_id,
    ) > 0
  )
    await onRetired?.();
  return true;
}

/** Run a call through the common flow. Runs inside the data store. */
export async function executeOperation(
  deps: ExecutorDeps,
  call: OperationCall,
): Promise<OperationOutcome> {
  const startedAt = deps.clock.now();
  const operation = deps.operations.get(call.operation);
  const opName: OperationName | undefined = operation?.name;
  try {
    const secretHash = await hashCallSecret(call);
    const now = deps.clock.now();

    // 1. Who is calling.
    const auth = authenticate(deps.db, call, secretHash, now);
    if (auth.kind === "unauthorized" || auth.kind === "forbidden")
      return { kind: auth.kind };
    if (auth.kind === "agent" && auth.agent.status === "suspended") {
      return respond({ status: "suspended", message_id: "A09" });
    }

    // 2. Rate limit, per connection or per login.
    const [rateKey, limit] =
      auth.kind === "agent"
        ? [auth.actor.credential_id, MCP_CALLS_PER_MINUTE]
        : [auth.actor.session_id, API_CALLS_PER_MINUTE];
    const waitSeconds = deps.rateLimiter.take(rateKey, limit);
    if (waitSeconds > 0) {
      return respond({
        status: "rate_limited",
        retry_after: waitSeconds,
        message_id: "A10",
        message_params: { seconds: waitSeconds },
      });
    }

    const actor = auth.actor;
    const allowed =
      operation !== undefined && operation.actors.includes(actor.type);
    if (allowed && deps.db.mail)
      await prepareHostedMail(deps, call.operation, actor);
    const prepared = allowed
      ? await operation.prepare?.(
          deps.config,
          call.input,
          deps.db,
          actor,
          deps.clock.now(),
        )
      : undefined;
    if (deps.db.mail && allowed) {
      const current = authenticate(deps.db, call, secretHash, deps.clock.now());
      if (!sameConnection(actor, current)) return { kind: "unauthorized" };
    }
    const hasAfterCommit = allowed && operation.afterCommit !== undefined;
    const { step: first, undone } = firstStep(
      deps,
      actor,
      opName,
      (ctx) => runChecked(ctx, operation, call.input, prepared),
      hasAfterCommit,
    );
    // Nothing of an undone call is kept, so nothing is sent or given after it.
    if (undone) return respond(SUSPENDED);
    const afterFirst =
      !allowed || operation.afterCommit === undefined
        ? first
        : await operation.afterCommit(
            {
              config: deps.config,
              clock: deps.clock,
              commit: (fn) => commitOnly(deps, actor, fn),
            },
            first,
            prepared,
          );
    if (hasAfterCommit && !isWaiting(afterFirst)) {
      commitOnly(deps, actor, (ctx) => {
        record(ctx, opName, afterFirst);
      });
    }
    const result = isWaiting(afterFirst)
      ? await waitForResult(
          deps,
          actor,
          opName,
          operation,
          afterFirst,
          startedAt,
          () => authenticate(deps.db, call, secretHash, deps.clock.now()),
        )
      : afterFirst;
    return respond(
      !allowed || operation.finish === undefined
        ? result
        : await operation.finish(deps.config, result, prepared, actor),
    );
  } catch (error) {
    logEvent("operation_failed", {
      ...(opName === undefined ? {} : { operation: opName }),
      error_name: errorNameOf(error),
      elapsed_ms: deps.clock.now() - startedAt,
    });
    return { kind: "failed" };
  }

  function respond(result: OpResult<unknown>): OperationOutcome {
    logEvent("operation_finished", {
      ...(opName === undefined ? {} : { operation: opName }),
      status: result.status,
      elapsed_ms: deps.clock.now() - startedAt,
    });
    return { kind: "result", result };
  }
}

/** Thrown inside the transaction to undo a call that took an agent over a limit. */
class OverLimits extends Error {}

const SUSPENDED: OpResult<never> = { status: "suspended", message_id: "A09" };

/**
 * The first step of a call. For an agent, it then counts what the agent has
 * done, this call included; if that is over a limit, the call is undone, and
 * the agent is stopped instead. The call that went over does nothing.
 * See docs/04_design/02_internal/03_processing_logic.md「10. おかしな動きの検知」
 */
function firstStep(
  deps: ExecutorDeps,
  actor: AgentActor | UserActor,
  opName: OperationName | undefined,
  fn: (ctx: OperationContext) => Step<unknown>,
  deferRecord: boolean,
): { step: Step<unknown>; undone: boolean } {
  if (actor.type !== "agent")
    return {
      step: inTransaction(deps, actor, opName, fn, deferRecord),
      undone: false,
    };
  try {
    const step = inTransaction(
      deps,
      actor,
      opName,
      (ctx) => {
        const outcome = fn(ctx);
        if (isOverLimits(ctx.db, actor.agent_id, ctx.now))
          throw new OverLimits();
        return outcome;
      },
      deferRecord,
    );
    return { step, undone: false };
  } catch (error) {
    if (!(error instanceof OverLimits)) throw error;
    const step = inTransaction(deps, actor, opName, (ctx) => {
      suspendForAnomaly(ctx, actor.agent_id);
      return SUSPENDED;
    });
    return { step, undone: true };
  }
}

/**
 * Run one step in a transaction at the current time. A step that decides the
 * result is recorded in the same transaction (step 8). Wakes asked for by the
 * step happen after the transaction is kept.
 */
function inTransaction(
  deps: ExecutorDeps,
  actor: AgentActor | UserActor,
  opName: OperationName | undefined,
  fn: (ctx: OperationContext) => Step<unknown>,
  deferRecord = false,
): Step<unknown> {
  return commitOnly(deps, actor, (ctx) => {
    const outcome = fn(ctx);
    if (!isWaiting(outcome) && !deferRecord) record(ctx, opName, outcome);
    return outcome;
  });
}

/** Run a synchronous SQLite transaction and flush queued wakes after commit. */
function commitOnly<T>(
  deps: ExecutorDeps,
  actor: AgentActor | UserActor,
  fn: (ctx: OperationContext) => T,
): T {
  const wakes: WakeKey[] = [];
  const notices: Notice[] = [];
  const now = deps.clock.now();
  const ctx: OperationContext = {
    sendingPaused: deps.config.sendingPaused === true,
    limits: deps.config.limits ?? { edition: "self-hosted" },
    db: deps.db,
    actor,
    now,
    wake: (key) => wakes.push(key),
    notify: (notice) => notices.push(notice),
  };
  const out = deps.db.transaction(() => fn(ctx));
  for (const key of wakes) deps.waiter.wake(key);
  // Not waited for: a notice does not hold up the answer. Sending never throws.
  if (notices.length > 0) void deps.config.notifier?.send(notices);
  return out;
}

/** 8. Record the call, and when the caller was last seen. */
function record(
  ctx: OperationContext,
  opName: OperationName | undefined,
  result: OpResult<unknown>,
): void {
  if (ctx.actor.type === "agent") {
    insertAuditLog(ctx.db, {
      id: newId(AuditLogId),
      at: ctx.now,
      actor: "agent",
      agent_id: ctx.actor.agent_id,
      action: "tool_called",
      operation: opName !== undefined && isToolName(opName) ? opName : null,
      result: result.status,
      target_id: null,
    });
    touchAgent(ctx.db, ctx.actor.agent_id, ctx.now);
  } else {
    touchSession(
      ctx.db,
      ctx.actor.session_id,
      ctx.now,
      ctx.now + SESSION_TTL_MS,
    );
  }
}

/**
 * Wait outside the transaction until the call has a result, or until the
 * call has waited as long as one call may. Each wake, and the end of the
 * wait's own limit, looks at the wait again. A wake that changed nothing (a
 * mail without a code) just waits again for the time left.
 */
async function waitForResult(
  deps: ExecutorDeps,
  actor: AgentActor | UserActor,
  opName: OperationName | undefined,
  operation: AnyOperation | undefined,
  first: Waiting,
  startedAt: number,
  check: () => ReturnType<typeof authenticate>,
): Promise<OpResult<unknown>> {
  const callEnds = startedAt + CALL_WAIT_MS;
  const returnedBefore = first.waiting.returned_before ?? null;
  let step: Step<unknown> = first;
  while (isWaiting(step)) {
    const { waiting } = step;
    const now = deps.clock.now();
    if (now >= callEnds) {
      const timedOut = waitingResult(waiting, returnedBefore);
      inTransaction(deps, actor, opName, () => timedOut);
      return timedOut;
    }
    // Listening starts inside waitFor, with nothing awaited since the last
    // transaction, so a wake in between cannot be missed.
    const ms = Math.min(callEnds, waiting.until) - now;
    if (ms > 0) await deps.waiter.waitFor(waiting.wake_on, ms);
    if (deps.db.mail) {
      if (deps.active && !(await deps.active())) return SUSPENDED;
      await prepareHostedMail(deps, opName ?? "");
      if (!sameConnection(actor, check())) return SUSPENDED;
    }
    step = inTransaction(deps, actor, opName, (ctx) =>
      resumeWait(ctx, operation, waiting.wait_id),
    );
  }
  return step;
}

/**
 * Look at a wait again. Operations that wait on their own (get_code) read it
 * themselves; a tier 2 call waits only for its approval. Runs inside the
 * transaction.
 */
function resumeWait(
  ctx: OperationContext,
  operation: AnyOperation | undefined,
  waitId: WaitId,
): Step<unknown> {
  // The agent may have been suspended, revoked, or deleted with all data
  // while it waited. It gets nothing more, the same as a new call would.
  if (
    ctx.actor.type === "agent" &&
    findAgent(ctx.db, ctx.actor.agent_id)?.status !== "active"
  )
    return { status: "suspended", message_id: "A09" };
  const wait = findWait(ctx.db, waitId);
  if (operation === undefined || wait === null)
    throw new Error("A wait cannot be resumed.");
  const step =
    operation.resume === undefined
      ? resumeApprovalWait(ctx, wait)
      : operation.resume(ctx, wait);
  // A wait past its limit must end, or the call would never return.
  if (isWaiting(step) && step.waiting.until <= ctx.now)
    throw new Error("A wait did not end at its limit.");
  return step;
}

/**
 * The result for a call that is still waiting: the request_id to call again
 * with, and the first-time next_step, which says what to do while waiting.
 */
function waitingResult(
  waiting: Waiting["waiting"],
  returnedBefore: WaitStatus | null,
): OpResult<unknown> {
  return {
    status: waiting.status,
    request_id: waiting.wait_id,
    retry_after: RETRY_AFTER_SECONDS,
    // The full text once per kind of waiting. A wait that went from a code
    // arriving to an approval gets A02, so the agent asks the user once.
    message_id:
      returnedBefore === waiting.status
        ? "A14"
        : waiting.status === "waiting_arrival"
          ? "A01"
          : "A02",
  };
}

/** Steps 3 to 7. Runs inside the transaction. */
function runChecked(
  ctx: OperationContext,
  operation: AnyOperation | undefined,
  rawInput: unknown,
  prepared: unknown,
): Step<unknown> {
  if (operation === undefined || !operation.actors.includes(ctx.actor.type)) {
    return { status: "not_available", message_id: "A18" };
  }

  // 3. Input shape. A call again with request_id only looks at its wait, so
  // it needs nothing else, not even a request_key.
  const recall =
    operation.recall === true && ctx.actor.type === "agent"
      ? recallOf(rawInput)
      : null;
  if (recall !== null) {
    return recall.success
      ? resumeRecall(ctx, operation, recall.request_id)
      : invalidInput("request_id");
  }
  const parsed = parseInput(operation.input, rawInput);
  if (!parsed.success) return invalidInput(parsed.field);
  const input: unknown = parsed.data;

  // 4. A repeated request_key gets the first result, without running again.
  // If the first call was left waiting, it continues that wait.
  const requestKey =
    operation.writes && ctx.actor.type === "agent" && isToolName(operation.name)
      ? requestKeyOf(input)
      : null;
  if (requestKey !== null && ctx.actor.type === "agent") {
    const stored = findRequestKey(ctx.db, ctx.actor.agent_id, requestKey);
    // A key already used for another tool is a mistake by the agent. Its
    // result belongs to the other tool, so it is not returned.
    if (stored !== null && stored.operation !== operation.name)
      return invalidInput("request_key");
    if (stored !== null) {
      const first = storedResultOf(stored.result);
      if (first.request_id !== undefined)
        return resumeRecall(ctx, operation, first.request_id);
      return operation.replay === undefined
        ? first
        : operation.replay(ctx, input, first);
    }
  }

  // 6. Scope, before the tier, so the user is never asked about something
  // the agent may not touch. Things outside it look the same as things that
  // do not exist.
  if (!operation.inScope(ctx, input))
    return { status: "not_found", message_id: "A07" };

  // 5. Tier. A person may run every tier. A tier 2 call goes to the user
  // when this version allows it; other tier 2 calls are not_available.
  let step: Step<unknown>;
  const tier = ctx.actor.type === "agent" ? operation.tier(ctx, input) : 1;
  if (tier === 2 && operation.approvable === true) {
    step = requestApproval(ctx, operation, input);
  } else if (tier !== 1) {
    return { status: "not_available", message_id: "A18" };
  } else {
    // 7. Run.
    step = operation.run(ctx, input, prepared);
  }

  if (
    requestKey !== null &&
    ctx.actor.type === "agent" &&
    operation.writes &&
    isToolName(operation.name)
  ) {
    // A call that waits keeps its request_id, so a repeat of the same
    // request_key finds the same wait instead of starting another.
    const stored: StoredResult = isWaiting(step)
      ? storedOf(waitingResult(step.waiting, null))
      : operation.storedResult(step);
    insertRequestKey(ctx.db, {
      agent_id: ctx.actor.agent_id,
      request_key: requestKey,
      operation: operation.name,
      result: stored,
      created_at: ctx.now,
    });
  }
  return step;
}

/**
 * Continue a wait the agent was given. Only the agent that started it, with
 * the same tool, may continue it; anything else looks as if it did not exist.
 */
function resumeRecall(
  ctx: OperationContext,
  operation: AnyOperation,
  waitId: WaitId,
): Step<unknown> {
  const wait = findWait(ctx.db, waitId);
  if (
    wait === null ||
    ctx.actor.type !== "agent" ||
    wait.agent_id !== ctx.actor.agent_id ||
    wait.tool !== operation.name
  )
    return { status: "not_found", message_id: "A07" };
  const step = resumeWait(ctx, operation, wait.id);
  if (!isWaiting(step)) return step;
  const seen = wait.status;
  return seen === "waiting_arrival" || seen === "waiting_approval"
    ? { waiting: { ...step.waiting, returned_before: seen } }
    : step;
}

/**
 * The request_id of a call again, or null when the input has none. Other
 * fields are ignored: the call only looks at the wait.
 */
function recallOf(
  input: unknown,
): { success: true; request_id: WaitId } | { success: false } | null {
  if (typeof input !== "object" || input === null || !("request_id" in input))
    return null;
  const parsed = WaitId.safeParse(input.request_id);
  return parsed.success
    ? { success: true, request_id: parsed.data }
    : { success: false };
}

function invalidInput(field: string): OpResult<unknown> {
  return {
    status: "invalid_input",
    message_id: "A08",
    message_params: { field },
  };
}

function storedOf(result: OpResult<unknown>): StoredResult {
  const { status, message_id, request_id } = result;
  return request_id === undefined
    ? { status, message_id }
    : { status, message_id, request_id };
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
