// create_address: an agent creates a dedicated address for itself. The local
// part is random only, so the address does not show which service it is for.
// The address goes into the ledger, with the service if the agent named one,
// and the agent may read the mail that comes to it.
// A deleted address is never issued again, so candidates are checked against
// the hashes of deleted addresses.
// See docs/04_design/01_external/04_crud.md「2-1. アドレスと台帳」 and
// docs/04_design/02_internal/00_internal_design.md「9. 設定値の一覧（案）」
import { SCREEN_API, type ParsedScreenInput } from "../../shared/screen-api";
import { findAgent } from "../../store/agents";
import { planHold } from "../../store/plan-pauses";
import { recordAddressChange } from "./manage-addresses";
import type { AgentId } from "../../shared/ids";
import type { OperationContext, Step } from "../core/operation";
import { z } from "zod";
import {
  ADDRESSES_PER_AGENT,
  ADDRESS_LOCAL_PART_LENGTH,
} from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import {
  AddressId,
  LedgerEntryId,
  ServiceId,
  ViewRuleId,
  newId,
  randomPart,
  type ServiceId as ServiceIdType,
} from "../../shared/ids";
import {
  addressExists,
  findAddress,
  isAddressOwner,
  listNonDeletedAddresses,
  countOwnedAddresses,
  insertAddress,
  isRetiredAddress,
} from "../../store/addresses";
import type { Db } from "../../store/db";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { findServiceByName, insertService } from "../../store/services";
import { insertViewRule } from "../../store/view-rules";
import { RequestKey } from "../core/inputs";
import type { OperationConfig, OperationDefinition } from "../core/operation";

/**
 * Candidates made before the transaction. A random address is almost never
 * taken, so a few are enough. If all are taken, the call fails.
 */
const CANDIDATES = 3;

const Input = z.strictObject({
  service: z.string().trim().min(1).max(100).optional(),
  request_key: RequestKey,
});

type Output = { address_id: AddressId; address: string };
type Candidate = { address: string; hash: string };

export const createAddress: OperationDefinition<
  z.infer<typeof Input>,
  Output,
  Candidate[]
> = {
  name: "create_address",
  actors: ["agent"],
  input: Input,
  writes: true,
  tier: () => 1,
  // It only creates something new for the caller.
  inScope: () => true,
  prepare: makeCandidates,
  run(ctx, input, candidates) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    return issue(ctx, ctx.actor.agent_id, input.service, candidates);
  },
  replay(ctx, _input, first) {
    const { data, ...result } = first;
    if (first.status !== "ok") return result;
    const issued = z
      .object({ address_id: AddressId, address: z.string() })
      .parse(data);
    if (
      ctx.limits.edition === "hosted" &&
      (ctx.actor.type !== "agent" ||
        findAddress(ctx.db, issued.address_id)?.status === "deleted" ||
        !isAddressOwner(ctx.db, ctx.actor.agent_id, issued.address_id))
    )
      return { status: "not_found", message_id: "A07" };
    return { ...result, data: issued };
  },
  storedResult: (result) => result,
};

// The dashboard can only issue for an active agent in this user's store.
// Keep the MCP caller's agent identity implicit and its schema unchanged.
export const createAgentAddress: OperationDefinition<
  ParsedScreenInput<"create_agent_address">,
  Output,
  Candidate[]
> = {
  name: "create_agent_address",
  actors: ["user"],
  input: SCREEN_API.create_agent_address.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findAgent(ctx.db, input.agent_id)?.status === "active" &&
    !planHold(ctx, input.agent_id).plan_hold,
  prepare: (config, raw) =>
    SCREEN_API.create_agent_address.input.safeParse(raw).success
      ? generateCandidates(config)
      : Promise.resolve([]),
  run(ctx, input, candidates) {
    return issue(ctx, input.agent_id, input.service, candidates);
  },
  storedResult: (result) => result,
};

function issue(
  ctx: OperationContext,
  agentId: AgentId,
  service: string | undefined,
  candidates: Candidate[],
): Step<Output> {
  const plan = ctx.limits.edition === "hosted" ? ctx.limits.limits : null;
  if (
    plan &&
    plan.addresses !== null &&
    listNonDeletedAddresses(ctx.db).filter((a) => a.kind === "dedicated")
      .length >= plan.addresses
  )
    return { status: "address_limit", message_id: "A17" };
  if (
    countOwnedAddresses(ctx.db, agentId) >=
    (plan?.addresses_per_agent ?? ADDRESSES_PER_AGENT)
  )
    return { status: "address_limit", message_id: "A17" };

  const address = candidates.find(
    (c) =>
      !addressExists(ctx.db, c.address) && !isRetiredAddress(ctx.db, c.hash),
  )?.address;
  if (address === undefined)
    throw new Error("Every address candidate was taken.");

  const addressId = newId(AddressId);
  insertAddress(ctx.db, {
    id: addressId,
    address,
    kind: "dedicated",
    status: "active",
    paused_at: null,
    paused_by: null,
    deleted_at: null,
    mail_connection_id: null,
    created_at: ctx.now,
  });
  const entryId = newId(LedgerEntryId);
  insertLedgerEntry(ctx.db, {
    id: entryId,
    agent_id: agentId,
    address_id: addressId,
    service_id:
      service === undefined ? null : serviceIdFor(ctx.db, service, ctx.now),
    source: "issued",
    registered_at: ctx.now,
  });
  // The owner may read the mail that comes to the address.
  insertViewRule(ctx.db, {
    id: newId(ViewRuleId),
    agent_id: agentId,
    address_id: addressId,
    sender: null,
    service_id: null,
    mail_kind: null,
    origin: "issued",
    origin_id: entryId,
    created_at: ctx.now,
  });
  if (ctx.actor.type === "user")
    recordAddressChange(ctx, addressId, agentId, "address_created");
  return {
    status: "ok",
    data: { address_id: addressId, address },
    // The next steps of signing up: register the service, then get_code.
    message_id: "A28",
  };
}

async function makeCandidates(
  config: OperationConfig,
  raw?: unknown,
): Promise<Candidate[]> {
  if (config.claim_address && !Input.safeParse(raw).success) return [];
  return generateCandidates(config);
}

async function generateCandidates(
  config: OperationConfig,
): Promise<Candidate[]> {
  // Without the setting, there is no address to give. This is a setup mistake.
  if (config.address_domain === "")
    throw new Error("The address domain is not set.");
  const domain = config.address_domain.toLowerCase();
  const candidates = await Promise.all(
    Array.from({ length: CANDIDATES }, async () => {
      const address = `${randomPart(ADDRESS_LOCAL_PART_LENGTH)}@${domain}`;
      return { address, hash: await sha256Hex(address) };
    }),
  );
  if (!config.claim_address) return candidates;
  for (const candidate of candidates)
    if (await config.claim_address(candidate.address)) return [candidate];
  return [];
}

/** The ID of the service with this name, added if it is new. */
function serviceIdFor(db: Db, name: string, now: number): ServiceIdType {
  const existing = findServiceByName(db, name);
  if (existing !== null) return existing.id;
  const id = newId(ServiceId);
  insertService(db, { id, name, created_at: now });
  return id;
}
