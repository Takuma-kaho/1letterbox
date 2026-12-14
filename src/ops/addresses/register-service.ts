// register_service: an agent records that it signed up for a service, with
// the address it used and the domains the service sends mail from. Codes
// from those domains are then known as the service's codes.
//
// Tier (who must agree):
// - A personal address: tier 2. Registering lets the agent get that
//   service's codes there.
// - The agent's own dedicated address: tier 1, unless it adds sender domains
//   to a service that already has some, or that another agent relies on, or
//   adds a domain that overlaps another service's (the same domain, a parent,
//   or a subdomain), even under a new name. Those domains decide which codes
//   count as the service's for every agent, so the user must agree (tier 2). Giving a service of its own its first
//   domains, as right after create_address(service), is tier 1.
// Registering again is not an error: new domains are added, and the existing
// ledger row is returned.
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」 and
// docs/04_design/01_external/10_operation_list.md「2-4. 段階を決めた理由（迷いそうなもの）」
import { z } from "zod";
import {
  AddressId,
  LedgerEntryId,
  ServiceId,
  newId,
  type LedgerEntryId as LedgerEntryIdType,
} from "../../shared/ids";
import {
  findAddress,
  findAddressByAddress,
  isAddressOwner,
  type AddressRow,
} from "../../store/addresses";
import {
  findLedgerEntryFor,
  insertLedgerEntry,
} from "../../store/ledger-entries";
import {
  findServiceByName,
  insertService,
  insertServiceDomain,
  isServiceUsedByOthers,
  listServiceDomains,
  overlapsOtherService,
} from "../../store/services";
import { hasViewRuleFor } from "../../store/view-rules";
import { RequestKey } from "../core/inputs";
import type {
  OperationContext,
  OperationDefinition,
  Tier,
} from "../core/operation";

/** A domain name in lower case, as `mail.example.com`. */
const Domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
  );

const Input = z
  .strictObject({
    service: z.string().trim().min(1).max(100),
    /** One of the agent's dedicated addresses. */
    address_id: AddressId.optional(),
    /** A personal address, by its text: the agent may not know its ID. */
    address: z.string().trim().toLowerCase().min(3).max(320).optional(),
    sender_domains: z
      .array(Domain)
      .min(1)
      .max(10)
      .transform((domains) => [...new Set(domains)]),
    request_key: RequestKey,
  })
  .refine(
    (input) =>
      (input.address_id === undefined) !== (input.address === undefined),
    {
      message: "Give address_id or address, not both.",
      path: ["address_id"],
    },
  );
type Input = z.infer<typeof Input>;

type Output = { entry_id: LedgerEntryIdType };

export const registerService: OperationDefinition<Input, Output> = {
  name: "register_service",
  actors: ["agent"],
  approvable: true,
  recall: true,
  input: Input,
  writes: true,
  tier: tierOf,
  inScope: (ctx, input) => targetOf(ctx, input) !== null,
  run(ctx, input) {
    const target = targetOf(ctx, input);
    if (ctx.actor.type !== "agent" || target === null)
      throw new Error("The address is not in scope.");
    const agentId = ctx.actor.agent_id;

    const existing = findServiceByName(ctx.db, input.service);
    const serviceId = existing?.id ?? newId(ServiceId);
    if (existing === null)
      insertService(ctx.db, {
        id: serviceId,
        name: input.service,
        created_at: ctx.now,
      });
    const known = listServiceDomains(ctx.db, serviceId);
    for (const domain of input.sender_domains)
      if (!known.includes(domain))
        insertServiceDomain(ctx.db, {
          service_id: serviceId,
          domain,
          added_at: ctx.now,
        });

    let entryId = findLedgerEntryFor(ctx.db, agentId, target.id, serviceId)?.id;
    if (entryId === undefined) {
      entryId = newId(LedgerEntryId);
      insertLedgerEntry(ctx.db, {
        id: entryId,
        agent_id: agentId,
        address_id: target.id,
        service_id: serviceId,
        source: "reported",
        registered_at: ctx.now,
      });
    }
    return { status: "ok", data: { entry_id: entryId }, message_id: "A23" };
  },
  storedResult: (result) => result,
};

/**
 * The address the input names, if the agent may register with it: its own
 * dedicated address, or a personal address it can read. Deleted ones and
 * others' addresses look as if they do not exist.
 */
function targetOf(ctx: OperationContext, input: Input): AddressRow | null {
  if (ctx.actor.type !== "agent") return null;
  const agentId = ctx.actor.agent_id;
  if (input.address_id !== undefined) {
    const address = findAddress(ctx.db, input.address_id);
    return address !== null &&
      address.kind === "dedicated" &&
      address.status !== "deleted" &&
      isAddressOwner(ctx.db, agentId, address.id)
      ? address
      : null;
  }
  const address =
    input.address === undefined
      ? null
      : findAddressByAddress(ctx.db, input.address);
  return address !== null &&
    address.kind === "personal" &&
    address.status !== "deleted" &&
    hasViewRuleFor(ctx.db, agentId, address.id)
    ? address
    : null;
}

function tierOf(ctx: OperationContext, input: Input): Tier {
  const target = targetOf(ctx, input);
  if (ctx.actor.type !== "agent" || target === null) return 1;
  if (target.kind === "personal") return 2;
  const service = findServiceByName(ctx.db, input.service);
  const known = service === null ? [] : listServiceDomains(ctx.db, service.id);
  const adding = input.sender_domains.filter((d) => !known.includes(d));
  if (adding.length === 0) return 1;
  // A domain that overlaps another service's would take that service's
  // codes, even under a new service name.
  if (
    adding.some((domain) =>
      overlapsOtherService(ctx.db, domain, service?.id ?? null),
    )
  )
    return 2;
  if (service === null) return 1;
  return known.length === 0 &&
    !isServiceUsedByOthers(ctx.db, service.id, ctx.actor.agent_id)
    ? 1
    : 2;
}
