// get_code: give an agent a verification code or login link sent to its
// address. If none has arrived, the call waits; if the user must approve,
// it waits for that. A code is given once and then deleted, with the other
// values taken from the same mail.
//
// Where it looks is decided again every time the call goes on, so an
// address the agent lost while waiting gives nothing.
// The value is decrypted only after the transaction, for the caller alone.
// Results kept in request_keys and waits never hold it.
// See docs/04_design/02_internal/03_processing_logic.md「6. 認証コードを渡す（`get_code`）」 and
// docs/04_design/01_external/06_data_exchange.md「3-6. 待つときの流れ」
import { z } from "zod";
import { CODE_KINDS, type CodeKind } from "../../shared/codes";
import {
  CODE_APPROVAL_TTL_MS,
  CODE_LOOKBACK_MS,
  CODE_WAIT_MS,
} from "../../shared/config";
import { decryptSecret, importSecretKey } from "../../shared/crypto";
import {
  AddressId,
  ApprovalId,
  CodeId,
  WaitId,
  newId,
  type AgentId,
  type ServiceId,
} from "../../shared/ids";
import { toIso } from "../../shared/time";
import type { OpResult, WakeKey } from "../../shared/types";
import {
  findAddress,
  isAddressOwner,
  type AddressRow,
} from "../../store/addresses";
import { findApproval, insertApproval } from "../../store/approval-requests";
import {
  codeContext,
  deleteCodesOfMail,
  findGivableCode,
  listGivableCodes,
  setCodeExpiry,
  type GivableCodeRow,
} from "../../store/codes";
import {
  confirmModeOf,
  findExplicitConfirmMode,
} from "../../store/confirm-settings";
import type { Db } from "../../store/db";
import {
  agentUsesService,
  listAddressesForService,
  listAgentServicesAt,
} from "../../store/ledger-entries";
import {
  findAgentServiceIdByDomain,
  findService,
  findServiceByName,
} from "../../store/services";
import {
  hasViewRuleFor,
  isAddressInView,
  listAddressIdsInView,
  listSharedAgentsForAddress,
} from "../../store/view-rules";
import {
  endWait,
  insertWait,
  linkWaitToApproval,
  type WaitRow,
} from "../../store/waits";
import { ENDED_RESULTS, expireApproval } from "../approvals/approvals";
import { RequestKey } from "../core/inputs";
import type {
  OperationContext,
  OperationDefinition,
  Step,
  Waiting,
} from "../core/operation";
import { storedResultOf } from "../core/stored-result";

const Input = z
  .strictObject({
    address_id: AddressId.optional(),
    /**
     * A service in the ledger. With address_id, it may also be the sender
     * domain of a candidate whose service is not in the ledger.
     */
    service: z.string().trim().min(1).max(100).optional(),
    request_key: RequestKey,
  })
  .refine(
    (input) => input.address_id !== undefined || input.service !== undefined,
    {
      message: "Give address_id or service.",
      path: ["address_id"],
    },
  );
type Input = z.infer<typeof Input>;

/** One choice of an ambiguous result: call again with its address_id and service. */
type Candidate = {
  service: string;
  address_id: AddressId;
  received_at: string;
};
type Output =
  /** Inside the transaction: the value is still encrypted. */
  | {
      kind: CodeKind;
      received_at: string;
      sealed: ArrayBuffer;
      context: string;
    }
  /** What the caller gets. */
  | { kind: CodeKind; received_at: string; value: string }
  /** What is kept: no value. */
  | { kind: CodeKind; received_at: string }
  | { candidates: Candidate[] };

/** Which codes the call asks for, besides where. */
type Selector =
  | { kind: "service"; id: ServiceId }
  | { kind: "domain"; domain: string }
  | null;

type Scope = {
  agentId: AgentId;
  /** The input of the first call, kept on the wait. */
  input: Input;
  addresses: Pick<AddressRow, "id" | "kind">[];
  selector: Selector;
};

export const getCode: OperationDefinition<Input, Output, CryptoKey> = {
  name: "get_code",
  actors: ["agent"],
  recall: true,
  input: Input,
  writes: true,
  tier: () => 1,
  inScope: (ctx, input) => scopeOf(ctx, input) !== null,
  run(ctx, input) {
    const scope = scopeOf(ctx, input);
    if (scope === null) throw new Error("get_code is not in scope.");
    const step = look(ctx, scope, ctx.now - CODE_LOOKBACK_MS, null);
    if (step !== null) return step;
    const waitId = newId(WaitId);
    insertWait(ctx.db, {
      id: waitId,
      agent_id: scope.agentId,
      tool: "get_code",
      input,
      status: "waiting_arrival",
      approval_id: null,
      result: null,
      started_at: ctx.now,
      expires_at: ctx.now + CODE_WAIT_MS,
    });
    return waitingArrival(waitId, scope, ctx.now + CODE_WAIT_MS);
  },
  resume(ctx, wait) {
    switch (wait.status) {
      case "waiting_arrival":
        return resumeArrival(ctx, wait);
      case "waiting_approval":
        return resumeApproval(ctx, wait);
      case "done":
      case "not_arrived":
      case "expired":
      case "rejected":
      case "cancelled":
        return keptResult(wait.result);
    }
  },
  // The key is read before the transaction, so a missing or broken key
  // fails the call before a code is deleted.
  prepare: (config) => importSecretKey(config.encryption_key),
  async finish(_config, result, key) {
    const data = result.data;
    if (data === undefined || !("sealed" in data)) return result;
    const value = await decryptSecret(
      key,
      new Uint8Array(data.sealed),
      data.context,
    );
    return {
      ...result,
      data: { kind: data.kind, value, received_at: data.received_at },
    };
  },
  storedResult: stored,
};

/**
 * Whether the agent may still be given this code: it is active, can still
 * read the address, and for a personal address, still has the code's
 * service there in its ledger. Checked again when the user approves (8-3).
 */
export function canStillGetCode(
  db: Db,
  agentId: AgentId,
  code: Pick<GivableCodeRow, "address_id" | "service_id" | "from_address">,
): boolean {
  const address = findAddress(db, code.address_id);
  if (address === null || !canReach(db, agentId, address)) return false;
  const serviceId = codeForAgent(db, agentId, code).service_id;
  return (
    address.kind !== "personal" ||
    (serviceId !== null &&
      listAgentServicesAt(db, agentId, address.id).includes(serviceId))
  );
}

/**
 * The code with the service it is for, as this agent sees it. The service
 * kept on the code is the first match of its sender domain over all
 * services; when two services share a domain, that may be another agent's.
 * A service the agent registered at the code's address with that domain
 * comes first, so each agent gets the codes of its own ledger.
 */
export function codeForAgent<
  T extends Pick<GivableCodeRow, "address_id" | "service_id" | "from_address">,
>(db: Db, agentId: AgentId, code: T): T {
  const domain = domainOf(code.from_address);
  const own =
    domain === ""
      ? null
      : findAgentServiceIdByDomain(db, agentId, code.address_id, domain);
  return own === null || own === code.service_id
    ? code
    : { ...code, service_id: own };
}

/**
 * Whether the agent may look at an address for codes. A dedicated address:
 * its own, or shared with it. A personal address: readable through its view
 * rules (a ledger row alone does not count), with at least one service the
 * agent registered there.
 */
function canReach(db: Db, agentId: AgentId, address: AddressRow): boolean {
  if (address.status === "deleted") return false;
  if (address.kind === "dedicated")
    return isAddressInView(db, agentId, address.id);
  return (
    hasViewRuleFor(db, agentId, address.id) &&
    listAgentServicesAt(db, agentId, address.id).length > 0
  );
}

/** A code the agent could get with get_code, without its value. */
export type WaitingCode = {
  address_id: AddressId;
  /** The service, or the sender's domain when it is not in the ledger. */
  service: string;
  received_at: string;
};

/**
 * The codes get_code could give the agent now, one per address and service,
 * newest first: for list_mails to point at get_code. Where it looks and
 * which codes count are get_code's own rules, so it never tells about a
 * code get_code would not give. Never the value.
 */
export function waitingCodes(
  ctx: OperationContext,
  filter: {
    address_id: AddressId | null;
    from: string | null;
    since: number | null;
  },
): WaitingCode[] {
  if (ctx.actor.type !== "agent") return [];
  const agentId = ctx.actor.agent_id;
  const ids =
    filter.address_id === null
      ? listAddressIdsInView(ctx.db, agentId)
      : [filter.address_id];
  const addresses = ids
    .map((id) => findAddress(ctx.db, id))
    .filter(
      (address): address is AddressRow =>
        address !== null && canReach(ctx.db, agentId, address),
    );
  if (addresses.length === 0) return [];
  const codes = givableCodes(
    ctx.db,
    { agentId, addresses, selector: null },
    Math.max(ctx.now - CODE_LOOKBACK_MS, filter.since ?? 0),
    ctx.now,
  ).filter((code) => filter.from === null || code.from_address === filter.from);
  const seen = new Set<string>();
  const waiting: WaitingCode[] = [];
  for (const code of codes) {
    const service = serviceLabel(ctx.db, code);
    const key = `${code.address_id} ${service}`;
    if (seen.has(key)) continue;
    seen.add(key);
    waiting.push({
      address_id: code.address_id,
      service,
      received_at: toIso(code.received_at),
    });
  }
  return waiting;
}

/** The service a code is for, or its sender's domain when that is not known. */
function serviceLabel(db: Db, code: GivableCodeRow): string {
  return (
    (code.service_id === null
      ? null
      : findService(db, code.service_id)?.name) ?? domainOf(code.from_address)
  );
}

/**
 * Where the call may look (processing logic 6-1, step 1). Null when nothing:
 * the agent then gets not_found, the same as for things that do not exist.
 */
function scopeOf(ctx: OperationContext, input: Input): Scope | null {
  if (ctx.actor.type !== "agent") return null;
  const agentId = ctx.actor.agent_id;
  const service =
    input.service === undefined
      ? null
      : findServiceByName(ctx.db, input.service);

  if (input.address_id === undefined) {
    if (service === null) return null;
    const addresses = listAddressesForService(ctx.db, agentId, service.id)
      .map((id) => findAddress(ctx.db, id))
      .filter(
        (address): address is AddressRow =>
          address !== null && canReach(ctx.db, agentId, address),
      );
    return addresses.length === 0
      ? null
      : {
          agentId,
          input,
          addresses,
          selector: { kind: "service", id: service.id },
        };
  }

  const address = findAddress(ctx.db, input.address_id);
  if (address === null || !canReach(ctx.db, agentId, address)) return null;
  // With an address, a name that is not a service is a sender domain, from
  // the candidates of an ambiguous result.
  const selector: Selector =
    service !== null
      ? { kind: "service", id: service.id }
      : input.service === undefined
        ? null
        : { kind: "domain", domain: input.service.toLowerCase() };
  return { agentId, input, addresses: [address], selector };
}

/**
 * Look for a code that arrived since `since`, and give it, ask the user for
 * it, or say which to pick. Null when there is none yet.
 */
function look(
  ctx: OperationContext,
  scope: Scope,
  since: number,
  waitId: WaitId | null,
): Step<Output> | null {
  const codes = givableCodes(ctx.db, scope, since, ctx.now);
  const groups = new Map<string, GivableCodeRow>();
  for (const code of codes) {
    const key = code.service_id ?? `domain:${domainOf(code.from_address)}`;
    if (!groups.has(key)) groups.set(key, code);
  }
  const chosen = [...groups.values()];
  if (chosen.length > 1) {
    const result: OpResult<Output> = {
      status: "ambiguous",
      data: {
        candidates: chosen.map((code) => ({
          service: serviceLabel(ctx.db, code),
          address_id: code.address_id,
          received_at: toIso(code.received_at),
        })),
      },
      message_id: "A06",
    };
    if (waitId !== null) endWait(ctx.db, waitId, "done", stored(result));
    return result;
  }
  const code = chosen[0];
  if (code === undefined) return null;
  return needsApproval(ctx.db, scope.agentId, code)
    ? askApproval(ctx, scope, code, waitId)
    : give(ctx, code, waitId);
}

/** The codes the call may get, newest first. */
function givableCodes(
  db: Db,
  scope: Pick<Scope, "agentId" | "addresses" | "selector">,
  since: number,
  now: number,
): GivableCodeRow[] {
  const kinds = new Map(scope.addresses.map((a) => [a.id, a.kind]));
  const codes = listGivableCodes(
    db,
    scope.addresses.map((a) => a.id),
    since,
    now,
  )
    .map((code) => codeForAgent(db, scope.agentId, code))
    .filter(
      (code) =>
        kinds.get(code.address_id) !== "personal" ||
        canStillGetCode(db, scope.agentId, code),
    );
  const { selector } = scope;
  if (selector === null) return codes;
  if (selector.kind === "domain")
    return codes.filter(
      (code) =>
        code.service_id === null &&
        domainOf(code.from_address) === selector.domain,
    );
  // The service's own codes first. Codes of no known service may still be
  // its codes (sent from a domain not registered yet), with approval.
  const own = codes.filter((code) => code.service_id === selector.id);
  return own.length > 0
    ? own
    : codes.filter((code) => code.service_id === null);
}

/**
 * Whether the user must approve this code (processing logic 6-1, step 4):
 * - Unverified senders and mails with suspicious signs always require approval.
 * - Personal addresses require a service in the agent's ledger (registering
 *   it needs the user's approval) and a "none" confirm mode, which a
 *   registered service has unless the user set it to "always".
 * - Exclusive dedicated addresses (owned by the agent and not shared) pass
 *   verified, low-risk codes without approval unless explicitly set to "always".
 * - Shared dedicated addresses require ledger membership and a "none" confirm mode.
 */
function needsApproval(
  db: Db,
  agentId: AgentId,
  code: GivableCodeRow,
): boolean {
  if (!code.sender_verified || code.has_risk) return true;
  const address = findAddress(db, code.address_id);
  if (address === null) return true;
  if (address.kind === "personal") {
    if (
      code.service_id === null ||
      !agentUsesService(db, agentId, code.service_id)
    ) {
      return true;
    }
    return confirmModeOf(db, agentId, code.service_id) !== "none";
  }
  const isExclusive =
    isAddressOwner(db, agentId, address.id) &&
    listSharedAgentsForAddress(db, address.id).length === 0;
  if (isExclusive) {
    if (code.service_id === null) return false;
    return (
      (findExplicitConfirmMode(db, agentId, code.service_id) ?? "none") !==
      "none"
    );
  }
  if (
    code.service_id === null ||
    !agentUsesService(db, agentId, code.service_id)
  ) {
    return true;
  }
  return confirmModeOf(db, agentId, code.service_id) !== "none";
}

/**
 * Ask the user, and keep the code at least until the request expires, so it
 * is not deleted 5 minutes after arrival while the user decides. The later
 * of the two is kept, so a second request for the same code (a shared
 * address) cannot shorten it.
 */
function askApproval(
  ctx: OperationContext,
  scope: Scope,
  code: GivableCodeRow,
  waitId: WaitId | null,
): Waiting {
  const approvalId = newId(ApprovalId);
  const expiresAt = ctx.now + CODE_APPROVAL_TTL_MS;
  insertApproval(ctx.db, {
    id: approvalId,
    agent_id: scope.agentId,
    kind: "code",
    target_id: code.id,
    operation: null,
    operation_input: null,
    status: "pending",
    created_at: ctx.now,
    expires_at: expiresAt,
    decided_at: null,
  });
  ctx.notify({ kind: "approval_request", approval_id: approvalId });
  setCodeExpiry(ctx.db, code.id, Math.max(code.expires_at, expiresAt));
  const id = waitId ?? newId(WaitId);
  if (waitId === null)
    insertWait(ctx.db, {
      id,
      agent_id: scope.agentId,
      tool: "get_code",
      input: scope.input,
      status: "waiting_approval",
      approval_id: approvalId,
      result: null,
      started_at: ctx.now,
      expires_at: expiresAt,
    });
  else linkWaitToApproval(ctx.db, id, approvalId, expiresAt);
  return {
    waiting: {
      wait_id: id,
      status: "waiting_approval",
      wake_on: [`wait:${id}`],
      until: expiresAt,
    },
  };
}

/** Give the code: delete it and the rest of its mail's values, and end the wait. */
function give(
  ctx: OperationContext,
  code: GivableCodeRow,
  waitId: WaitId | null,
  isApproved = false,
): OpResult<Output> {
  deleteCodesOfMail(ctx.db, code.mail_id);
  const received_at = toIso(code.received_at);
  const result: OpResult<Output> = {
    status: "ok",
    data: {
      kind: code.kind,
      received_at,
      sealed: code.value,
      context: ctx.db.mail
        ? codeContext(code.mail_id, code.address_id, code.kind)
        : "codes.value",
    },
    message_id: isApproved ? "A30" : "A23",
  };
  if (waitId !== null) endWait(ctx.db, waitId, "done", stored(result));
  return result;
}

function resumeArrival(ctx: OperationContext, wait: WaitRow): Step<Output> {
  if (ctx.now >= wait.expires_at) {
    const result: OpResult<Output> = {
      status: "not_arrived",
      message_id: "A03",
    };
    endWait(ctx.db, wait.id, "not_arrived", result);
    return result;
  }
  const scope = scopeOf(ctx, Input.parse(wait.input));
  if (scope === null) {
    endWait(ctx.db, wait.id, "cancelled", ENDED_RESULTS.cancelled);
    return ENDED_RESULTS.cancelled;
  }
  return (
    look(ctx, scope, wait.started_at - CODE_LOOKBACK_MS, wait.id) ??
    waitingArrival(wait.id, scope, wait.expires_at)
  );
}

function resumeApproval(ctx: OperationContext, wait: WaitRow): Step<Output> {
  const approval = findApproval(ctx.db, ApprovalId.parse(wait.approval_id));
  if (approval === null) throw new Error("A wait has no approval request.");
  if (approval.status === "pending") {
    if (approval.expires_at <= ctx.now) {
      expireApproval(ctx, approval);
      return ENDED_RESULTS.expired;
    }
    return {
      waiting: {
        wait_id: wait.id,
        status: "waiting_approval",
        wake_on: [`wait:${wait.id}`],
        until: approval.expires_at,
      },
    };
  }
  // Rejecting, expiring, and cancelling end the waits too, so a wait still
  // open is on an approved request.
  if (approval.status !== "approved")
    throw new Error("A decided request left its wait open.");
  // Approved codes stay 10 minutes from the approval; past that, or if the
  // agent lost the address, nothing is given.
  const code = findGivableCode(ctx.db, CodeId.parse(approval.target_id));
  if (code === null || code.expires_at <= ctx.now) {
    endWait(ctx.db, wait.id, "expired", ENDED_RESULTS.expired);
    return ENDED_RESULTS.expired;
  }
  if (!canStillGetCode(ctx.db, wait.agent_id, code)) {
    endWait(ctx.db, wait.id, "cancelled", ENDED_RESULTS.cancelled);
    return ENDED_RESULTS.cancelled;
  }
  return give(ctx, code, wait.id, true);
}

function waitingArrival(waitId: WaitId, scope: Scope, until: number): Waiting {
  return {
    waiting: {
      wait_id: waitId,
      status: "waiting_arrival",
      wake_on: [
        `wait:${waitId}`,
        ...scope.addresses.map((a): WakeKey => `address:${a.id}`),
      ],
      until,
    },
  };
}

/** What is kept for the call: never the value. */
function stored(result: OpResult<Output>) {
  const { status, message_id } = result;
  const data = result.data;
  if (data === undefined) return { status, message_id };
  return {
    status,
    message_id,
    data:
      "candidates" in data
        ? { candidates: data.candidates }
        : { kind: data.kind, received_at: data.received_at },
  };
}

/** What is kept, as it was kept. It holds no value, only the kind and time. */
const KeptData = z
  .union([
    z.object({ kind: z.enum(CODE_KINDS), received_at: z.string() }),
    z.object({
      candidates: z.array(
        z.object({
          service: z.string(),
          address_id: AddressId,
          received_at: z.string(),
        }),
      ),
    }),
  ])
  .optional();

function keptResult(value: unknown): OpResult<Output> {
  const { status, message_id, data } = storedResultOf(value);
  const kept = KeptData.parse(data);
  return kept === undefined
    ? { status, message_id }
    : { status, message_id, data: kept };
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1).toLowerCase();
}
