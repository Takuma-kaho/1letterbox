import { planHold } from "../../store/plan-pauses";
// Address & ledger management operations for S02 (Addresses tab in S03 +
// cross-agent search popup): list_addresses, delete_address,
// transfer_agent_address, share_agent_address, unshare_agent_address, and
// set_sender_kind. delete_address and set_sender_kind are also agent tools
// that wait for the user's approval (tier 2).
// See docs/04_design/01_external/04_crud.md「2-1. アドレスと台帳」「4」「5」 and
// docs/04_design/02_internal/04_screen_detail.md「3-6. S02 台帳」
import { z } from "zod";
import { sha256Hex } from "../../shared/crypto";
import {
  AddressId,
  AuditLogId,
  CodeId,
  LedgerEntryId,
  MailId,
  OutgoingMailId,
  ServiceId,
  ViewRuleId,
  newId,
  type AgentId,
  type ServiceId as ServiceIdType,
} from "../../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenAddress,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import type { OpResult } from "../../shared/types";
import {
  findAddress,
  countOwnedAddresses,
  findAddressOwner,
  insertRetiredAddress,
  isAddressOwner,
  listAddressesForAgent,
  listNonDeletedAddresses,
  markAddressDeleted,
  type AddressRow,
} from "../../store/addresses";
import { findAgent } from "../../store/agents";
import { ApprovalRow, decideApproval } from "../../store/approval-requests";
import { insertAuditLog } from "../../store/audit-logs";
import { deleteCodesByAddress, findCode } from "../../store/codes";
import {
  deleteConfirmSetting,
  listConfirmSettingsForAgent,
  upsertConfirmSetting,
} from "../../store/confirm-settings";
import type { Db } from "../../store/db";
import {
  agentUsesService,
  deleteLedgerEntriesByAddress,
  deleteLedgerEntry,
  findIssuedLedgerEntry,
  findLedgerEntry,
  findLedgerEntryFor,
  insertLedgerEntry,
  listLedgerEntriesByAddress,
  updateLedgerEntryAgent,
  updateLedgerEntryService,
} from "../../store/ledger-entries";
import { listMailConnections } from "../../store/mail-connections";
import {
  findMail,
  hideMailsByAddress,
  updateMailsKindBySender,
} from "../../store/mails";
import { sealSender, type SealedSender } from "../../store/sender-secrets";
import {
  deleteSenderKind,
  upsertSenderKind,
  setHostedSenderKind,
} from "../../store/sender-kinds";
import {
  deleteServiceIfUnused,
  findService,
  findServiceByName,
  insertService,
  insertServiceDomain,
  isServiceUsedByOthers,
  listServiceDomains,
  renameService,
  replaceServiceDomains,
} from "../../store/services";
import {
  deleteSharedViewRules,
  deleteViewRulesByAddress,
  hasSharedViewRule,
  insertViewRule,
  isAddressReadByOthers,
  listSharedAgentsForAddress,
  transferAddressViewRules,
} from "../../store/view-rules";
import { ENDED_RESULTS, endWaits } from "../approvals/approvals";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "../core/operation";

export function recordAddressChange(
  ctx: OperationContext,
  targetId: string | null,
  agentId: AgentId | null,
  result: string,
): void {
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "user",
    agent_id: agentId,
    action: "setting_changed",
    operation: null,
    result,
    target_id: targetId,
  });
}

export function isDedicatedLive(
  db: Db,
  addressId: AddressId,
): AddressRow | null {
  const row = findAddress(db, addressId);
  if (row === null || row.kind !== "dedicated" || row.status === "deleted") {
    return null;
  }
  return row;
}

function approvalMatchesAddress(
  db: Db,
  approval: ApprovalRow,
  addressId: AddressId,
): boolean {
  if (approval.kind === "code") {
    const parsed = CodeId.safeParse(approval.target_id);
    return (
      parsed.success && findCode(db, parsed.data)?.address_id === addressId
    );
  }
  if (approval.kind === "attachment") {
    const parsed = MailId.safeParse(approval.target_id);
    return (
      parsed.success && findMail(db, parsed.data)?.address_id === addressId
    );
  }
  if (approval.kind === "send") {
    const parsed = OutgoingMailId.safeParse(approval.target_id);
    if (!parsed.success) return false;
    return (
      db.first(
        z.object({ found: z.literal(1) }),
        "SELECT 1 AS found FROM outgoing_mails WHERE id = ? AND from_address_id = ?",
        parsed.data,
        addressId,
      ) !== null
    );
  }
  // An operation names the address at the top (delete_address) or in its
  // value (change_permission adding a view rule).
  const fields = z
    .object({
      address_id: z.unknown(),
      value: z.object({ address_id: z.unknown() }).partial().optional(),
    })
    .partial()
    .safeParse(approval.operation_input);
  return (
    fields.success &&
    (fields.data.address_id === addressId ||
      fields.data.value?.address_id === addressId)
  );
}

/** Cancel pending approvals targeting an address (for all agents or one agent). */
function cancelAddressApprovals(
  ctx: OperationContext,
  addressId: AddressId,
  agentId: AgentId | null,
): void {
  const pending =
    agentId === null
      ? ctx.db.all(
          ApprovalRow,
          "SELECT * FROM approval_requests WHERE status = 'pending' ORDER BY created_at, id",
        )
      : ctx.db.all(
          ApprovalRow,
          "SELECT * FROM approval_requests WHERE status = 'pending' AND agent_id = ? ORDER BY created_at, id",
          agentId,
        );
  for (const approval of pending) {
    if (!approvalMatchesAddress(ctx.db, approval, addressId)) continue;
    if (decideApproval(ctx.db, approval.id, "cancelled", ctx.now)) {
      endWaits(ctx, approval, "cancelled", ENDED_RESULTS.cancelled);
    }
  }
}

function formatScreenAddress(
  db: Db,
  row: AddressRow,
  forAgentId?: AgentId,
): ScreenAddress {
  const allEntries = listLedgerEntriesByAddress(db, row.id);
  const entries =
    row.kind === "personal" && forAgentId !== undefined
      ? allEntries.filter((e) => e.agent_id === forAgentId)
      : allEntries;
  const ownerId = findAddressOwner(db, row.id);
  const owner = ownerId === null ? null : findAgent(db, ownerId);
  return {
    address_id: row.id,
    address: row.address,
    kind: row.kind,
    status: row.status === "paused" ? "paused" : "active",
    paused_by: row.paused_by,
    owner_agent_id: owner?.id ?? null,
    owner_agent_name: owner?.name ?? null,
    services: entries.map((entry) => {
      const service =
        entry.service_id === null ? null : findService(db, entry.service_id);
      return {
        entry_id: entry.id,
        service_id: entry.service_id,
        name: service?.name ?? null,
        source: entry.source,
        domains:
          entry.service_id === null
            ? []
            : listServiceDomains(db, entry.service_id),
      };
    }),
    shared_with: listSharedAgentsForAddress(db, row.id),
    created_at: toIso(row.created_at),
  };
}

export const listAddresses: OperationDefinition<
  ParsedScreenInput<"list_addresses">,
  ScreenOutput<"list_addresses">
> = {
  name: "list_addresses",
  actors: ["user"],
  input: SCREEN_API.list_addresses.input,
  writes: false,
  tier: () => 3,
  inScope: (ctx, input) =>
    input.agent_id === undefined || findAgent(ctx.db, input.agent_id) !== null,
  run(ctx, input) {
    let rows: AddressRow[];
    if (input.agent_id === undefined) {
      rows = listNonDeletedAddresses(ctx.db);
    } else {
      const agentRows = listAddressesForAgent(ctx.db, input.agent_id);
      if (input.include_personal === true) {
        const seen = new Set(agentRows.map((r) => r.id));
        const personalRows: AddressRow[] = [];
        for (const conn of listMailConnections(ctx.db)) {
          if (conn.status === "disconnected" || seen.has(conn.address_id)) {
            continue;
          }
          const addr = findAddress(ctx.db, conn.address_id);
          if (addr !== null && addr.status !== "deleted") {
            personalRows.push(addr);
            seen.add(addr.id);
          }
        }
        rows = [...agentRows, ...personalRows];
      } else {
        rows = agentRows;
      }
    }
    return {
      status: "ok",
      data: {
        addresses: rows.map((row) => ({
          ...formatScreenAddress(ctx.db, row, input.agent_id),
          ...planHold(ctx, row.id),
        })),
      },
      message_id: "A23",
    };
  },
};

export const addAddressService: OperationDefinition<
  ParsedScreenInput<"add_address_service">,
  ScreenOutput<"add_address_service">
> = {
  name: "add_address_service",
  actors: ["user"],
  input: SCREEN_API.add_address_service.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const agent = findAgent(ctx.db, input.agent_id);
    if (agent === null || agent.status === "revoked") return false;
    const addr = findAddress(ctx.db, input.address_id);
    if (addr === null || addr.status === "deleted") return false;
    if (addr.kind === "dedicated") {
      return isAddressOwner(ctx.db, input.agent_id, addr.id);
    }
    return true;
  },
  run(ctx, input) {
    const addr = findAddress(ctx.db, input.address_id);
    if (addr === null || addr.status === "deleted") {
      return { status: "not_found", message_id: "A07" };
    }
    const existingService = findServiceByName(ctx.db, input.name);
    const serviceId = existingService?.id ?? newId(ServiceId);
    if (existingService === null) {
      insertService(ctx.db, {
        id: serviceId,
        name: input.name,
        created_at: ctx.now,
      });
    }
    for (const domain of input.domains) {
      insertServiceDomain(ctx.db, {
        service_id: serviceId,
        domain,
        added_at: ctx.now,
      });
    }

    const existingEntry = findLedgerEntryFor(
      ctx.db,
      input.agent_id,
      addr.id,
      serviceId,
    );
    let entryId: LedgerEntryId;
    if (existingEntry !== null) {
      entryId = existingEntry.id;
    } else {
      const issued =
        addr.kind === "dedicated"
          ? findIssuedLedgerEntry(ctx.db, input.agent_id, addr.id)
          : null;
      if (issued !== null && issued.service_id === null) {
        updateLedgerEntryService(ctx.db, issued.id, serviceId);
        entryId = issued.id;
      } else {
        entryId = newId(LedgerEntryId);
        insertLedgerEntry(ctx.db, {
          id: entryId,
          agent_id: input.agent_id,
          address_id: addr.id,
          service_id: serviceId,
          source: "reported",
          registered_at: ctx.now,
        });
      }
    }

    recordAddressChange(ctx, addr.id, input.agent_id, "service_added");
    return {
      status: "ok",
      data: { entry_id: entryId, service_id: serviceId },
      message_id: "I05",
    };
  },
  storedResult: (result) => result,
};

export const updateAddressService: OperationDefinition<
  ParsedScreenInput<"update_address_service">,
  ScreenOutput<"update_address_service">
> = {
  name: "update_address_service",
  actors: ["user"],
  input: SCREEN_API.update_address_service.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const entry = findLedgerEntry(ctx.db, input.entry_id);
    if (entry === null || entry.service_id === null) return false;
    const addr = findAddress(ctx.db, entry.address_id);
    return addr !== null && addr.status !== "deleted";
  },
  run(ctx, input) {
    const entry = findLedgerEntry(ctx.db, input.entry_id);
    if (entry === null || entry.service_id === null) {
      return { status: "not_found", message_id: "A07" };
    }
    const oldService = findService(ctx.db, entry.service_id);
    if (oldService === null) {
      return { status: "not_found", message_id: "A07" };
    }

    const existingByName = findServiceByName(ctx.db, input.name);
    let finalEntryId = entry.id;
    let finalServiceId: ServiceIdType;

    if (existingByName !== null && existingByName.id === oldService.id) {
      renameService(ctx.db, oldService.id, input.name);
      if (!isServiceUsedByOthers(ctx.db, oldService.id, entry.agent_id)) {
        replaceServiceDomains(ctx.db, oldService.id, input.domains, ctx.now);
      } else {
        for (const domain of input.domains) {
          insertServiceDomain(ctx.db, {
            service_id: oldService.id,
            domain,
            added_at: ctx.now,
          });
        }
      }
      finalServiceId = oldService.id;
    } else if (existingByName !== null) {
      const duplicate = findLedgerEntryFor(
        ctx.db,
        entry.agent_id,
        entry.address_id,
        existingByName.id,
      );
      if (duplicate !== null) {
        if (entry.source === "issued") {
          deleteLedgerEntry(ctx.db, duplicate.id);
          updateLedgerEntryService(ctx.db, entry.id, existingByName.id);
        } else {
          deleteLedgerEntry(ctx.db, entry.id);
          finalEntryId = duplicate.id;
        }
      } else {
        updateLedgerEntryService(ctx.db, entry.id, existingByName.id);
      }
      if (!isServiceUsedByOthers(ctx.db, existingByName.id, entry.agent_id)) {
        replaceServiceDomains(
          ctx.db,
          existingByName.id,
          input.domains,
          ctx.now,
        );
      } else {
        for (const domain of input.domains) {
          insertServiceDomain(ctx.db, {
            service_id: existingByName.id,
            domain,
            added_at: ctx.now,
          });
        }
      }
      if (!agentUsesService(ctx.db, entry.agent_id, oldService.id)) {
        deleteConfirmSetting(ctx.db, entry.agent_id, oldService.id);
      }
      deleteServiceIfUnused(ctx.db, oldService.id);
      finalServiceId = existingByName.id;
    } else if (!isServiceUsedByOthers(ctx.db, oldService.id, entry.agent_id)) {
      renameService(ctx.db, oldService.id, input.name);
      replaceServiceDomains(ctx.db, oldService.id, input.domains, ctx.now);
      finalServiceId = oldService.id;
    } else {
      const prevMode = listConfirmSettingsForAgent(ctx.db, entry.agent_id).find(
        (c) => c.service_id === oldService.id,
      )?.mode;
      const newServiceId = newId(ServiceId);
      insertService(ctx.db, {
        id: newServiceId,
        name: input.name,
        created_at: ctx.now,
      });
      replaceServiceDomains(ctx.db, newServiceId, input.domains, ctx.now);
      updateLedgerEntryService(ctx.db, entry.id, newServiceId);
      if (prevMode !== undefined) {
        upsertConfirmSetting(ctx.db, {
          agent_id: entry.agent_id,
          service_id: newServiceId,
          mode: prevMode,
        });
      }
      if (!agentUsesService(ctx.db, entry.agent_id, oldService.id)) {
        deleteConfirmSetting(ctx.db, entry.agent_id, oldService.id);
      }
      finalServiceId = newServiceId;
    }

    recordAddressChange(
      ctx,
      entry.address_id,
      entry.agent_id,
      "service_updated",
    );
    return {
      status: "ok",
      data: { entry_id: finalEntryId, service_id: finalServiceId },
      message_id: "I05",
    };
  },
  storedResult: (result) => result,
};

export const removeAddressService: OperationDefinition<
  ParsedScreenInput<"remove_address_service">,
  never
> = {
  name: "remove_address_service",
  actors: ["user"],
  input: SCREEN_API.remove_address_service.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    const entry = findLedgerEntry(ctx.db, input.entry_id);
    return entry !== null && entry.service_id !== null;
  },
  run(ctx, input) {
    const entry = findLedgerEntry(ctx.db, input.entry_id);
    if (entry === null || entry.service_id === null) {
      return { status: "not_found", message_id: "A07" };
    }
    const oldServiceId = entry.service_id;
    if (entry.source === "issued") {
      updateLedgerEntryService(ctx.db, entry.id, null);
    } else {
      deleteLedgerEntry(ctx.db, entry.id);
    }
    if (!agentUsesService(ctx.db, entry.agent_id, oldServiceId)) {
      deleteConfirmSetting(ctx.db, entry.agent_id, oldServiceId);
    }
    deleteServiceIfUnused(ctx.db, oldServiceId);
    recordAddressChange(
      ctx,
      entry.address_id,
      entry.agent_id,
      "service_removed",
    );
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

type PreparedDelete = { address: string; hash: string } | null;

export const deleteAddress: OperationDefinition<
  ParsedScreenInput<"delete_address">,
  never,
  PreparedDelete
> = {
  name: "delete_address",
  actors: ["agent", "user"],
  approvable: true,
  recall: true,
  input: SCREEN_API.delete_address.input,
  writes: true,
  // An agent deletes its own address that no other agent reads right away, as
  // it made it without approval. One another agent reads (shared to it, or
  // given to it by the user) needs the user's approval, as it loses it too.
  tier: (ctx, input) =>
    isAddressReadByOthers(
      ctx.db,
      input.address_id,
      ctx.actor.type === "agent" ? ctx.actor.agent_id : null,
    )
      ? 2
      : 1,
  inScope: (ctx, input) =>
    isDedicatedLive(ctx.db, input.address_id) !== null &&
    (ctx.actor.type === "user" ||
      isAddressOwner(ctx.db, ctx.actor.agent_id, input.address_id)),
  async prepare(
    _config: OperationConfig,
    rawInput?: unknown,
    db?: Db,
  ): Promise<PreparedDelete> {
    if (db === undefined) return null;
    const parsed = SCREEN_API.delete_address.input.safeParse(rawInput);
    if (!parsed.success) return null;
    const addr = isDedicatedLive(db, parsed.data.address_id);
    if (addr === null) return null;
    return { address: addr.address, hash: await sha256Hex(addr.address) };
  },
  run(ctx, input, prepared) {
    const addr = isDedicatedLive(ctx.db, input.address_id);
    if (addr === null) return { status: "not_found", message_id: "A07" };
    if (prepared === null || prepared.address !== addr.address) {
      throw new Error("Address hash was not prepared.");
    }

    const ownerId = findAddressOwner(ctx.db, addr.id);
    const entries = listLedgerEntriesByAddress(ctx.db, addr.id);
    const serviceIds = new Set<ServiceIdType>();
    for (const entry of entries) {
      if (entry.service_id !== null) serviceIds.add(entry.service_id);
    }

    // Cancel pending approvals while codes and outgoing mails still exist to inspect.
    cancelAddressApprovals(ctx, addr.id, null);
    ctx.db.run(
      "UPDATE outgoing_mails SET status = 'cancelled' WHERE from_address_id = ? AND status = 'waiting'",
      addr.id,
    );

    insertRetiredAddress(ctx.db, prepared.hash, ctx.now);
    markAddressDeleted(ctx.db, addr.id, ctx.now);
    hideMailsByAddress(ctx.db, addr.id);
    deleteCodesByAddress(ctx.db, addr.id);
    deleteViewRulesByAddress(ctx.db, addr.id);
    deleteLedgerEntriesByAddress(ctx.db, addr.id);

    for (const serviceId of serviceIds) {
      if (ownerId !== null && !agentUsesService(ctx.db, ownerId, serviceId)) {
        deleteConfirmSetting(ctx.db, ownerId, serviceId);
      }
      deleteServiceIfUnused(ctx.db, serviceId);
    }

    recordAddressChange(ctx, addr.id, ownerId, "address_deleted");
    return {
      status: "ok",
      message_id: ctx.actor.type === "agent" ? "A23" : "I05",
    };
  },
  storedResult: (result) => result,
};

/**
 * Whether an address can go to this agent: an agent that is not revoked and
 * is not the address's owner.
 */
export function isAddressTarget(
  db: Db,
  addressId: AddressId,
  toAgentId: AgentId,
): boolean {
  const target = findAgent(db, toAgentId);
  return (
    target !== null &&
    target.status !== "revoked" &&
    findAddressOwner(db, addressId) !== target.id
  );
}

/**
 * Move a dedicated address, with its ledger entries and read rules, from its
 * owner to another agent. Approvals and waiting mail of the old owner on it
 * are cancelled.
 */
export function moveAddress(
  ctx: OperationContext,
  addressId: AddressId,
  toAgentId: AgentId,
): OpResult<never> {
  const ownerId = findAddressOwner(ctx.db, addressId);
  if (ownerId === null) return { status: "not_found", message_id: "A07" };

  if (
    ctx.limits.edition === "hosted" &&
    ownerId !== toAgentId &&
    countOwnedAddresses(ctx.db, toAgentId) >=
      ctx.limits.limits.addresses_per_agent
  )
    return { status: "address_limit", message_id: "A17" };
  cancelAddressApprovals(ctx, addressId, ownerId);
  ctx.db.run(
    "UPDATE outgoing_mails SET status = 'cancelled' WHERE from_address_id = ? AND agent_id = ? AND status = 'waiting'",
    addressId,
    ownerId,
  );

  const entries = listLedgerEntriesByAddress(ctx.db, addressId);
  const ownerEntries = entries.filter((e) => e.agent_id === ownerId);
  const movedServices = new Set<ServiceIdType>();

  // Move the issued row first so any conflicting reported row on to_agent_id is replaced cleanly.
  const sorted = [...ownerEntries].sort((a, b) =>
    a.source === "issued" && b.source !== "issued"
      ? -1
      : b.source === "issued" && a.source !== "issued"
        ? 1
        : 0,
  );
  for (const entry of sorted) {
    if (entry.service_id !== null) {
      movedServices.add(entry.service_id);
      const existingTarget = findLedgerEntryFor(
        ctx.db,
        toAgentId,
        addressId,
        entry.service_id,
      );
      if (existingTarget !== null) {
        if (entry.source === "issued") {
          deleteLedgerEntry(ctx.db, existingTarget.id);
          updateLedgerEntryAgent(ctx.db, entry.id, toAgentId);
        } else {
          deleteLedgerEntry(ctx.db, entry.id);
        }
        continue;
      }
    }
    updateLedgerEntryAgent(ctx.db, entry.id, toAgentId);
  }

  transferAddressViewRules(ctx.db, addressId, ownerId, toAgentId);
  for (const serviceId of movedServices) {
    if (!agentUsesService(ctx.db, ownerId, serviceId)) {
      deleteConfirmSetting(ctx.db, ownerId, serviceId);
    }
  }

  recordAddressChange(ctx, addressId, toAgentId, "address_transferred");
  return { status: "ok", message_id: "I05" };
}

/** Let another agent read the mail at a dedicated address. */
export function shareAddressWith(
  ctx: OperationContext,
  addressId: AddressId,
  toAgentId: AgentId,
): OpResult<never> {
  if (!hasSharedViewRule(ctx.db, toAgentId, addressId)) {
    insertViewRule(ctx.db, {
      id: newId(ViewRuleId),
      agent_id: toAgentId,
      address_id: addressId,
      sender: null,
      service_id: null,
      mail_kind: null,
      origin: "shared",
      origin_id: null,
      created_at: ctx.now,
    });
  }
  recordAddressChange(ctx, addressId, toAgentId, "address_shared");
  return { status: "ok", message_id: "I05" };
}

export const transferAgentAddress: OperationDefinition<
  ParsedScreenInput<"transfer_agent_address">,
  never
> = {
  name: "transfer_agent_address",
  actors: ["user"],
  input: SCREEN_API.transfer_agent_address.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    isDedicatedLive(ctx.db, input.address_id) !== null &&
    findAddressOwner(ctx.db, input.address_id) !== null &&
    isAddressTarget(ctx.db, input.address_id, input.to_agent_id),
  run: (ctx, input) => moveAddress(ctx, input.address_id, input.to_agent_id),
  storedResult: (result) => result,
};

export const shareAgentAddress: OperationDefinition<
  ParsedScreenInput<"share_agent_address">,
  never
> = {
  name: "share_agent_address",
  actors: ["user"],
  input: SCREEN_API.share_agent_address.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    isDedicatedLive(ctx.db, input.address_id) !== null &&
    isAddressTarget(ctx.db, input.address_id, input.to_agent_id),
  run: (ctx, input) =>
    shareAddressWith(ctx, input.address_id, input.to_agent_id),
  storedResult: (result) => result,
};

export const unshareAgentAddress: OperationDefinition<
  ParsedScreenInput<"unshare_agent_address">,
  never
> = {
  name: "unshare_agent_address",
  actors: ["user"],
  input: SCREEN_API.unshare_agent_address.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    if (isDedicatedLive(ctx.db, input.address_id) === null) return false;
    return (
      input.agent_id === undefined || findAgent(ctx.db, input.agent_id) !== null
    );
  },
  run(ctx, input) {
    deleteSharedViewRules(ctx.db, input.address_id, input.agent_id);
    recordAddressChange(
      ctx,
      input.address_id,
      input.agent_id ?? null,
      "address_unshared",
    );
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const setSenderKind: OperationDefinition<
  ParsedScreenInput<"set_sender_kind">,
  never,
  { rule: SealedSender; ids: MailId[] } | null
> = {
  name: "set_sender_kind",
  actors: ["agent", "user"],
  approvable: true,
  recall: true,
  input: SCREEN_API.set_sender_kind.input,
  async prepare(_config, raw, db) {
    if (!db?.mail) return null;
    const parsed = SCREEN_API.set_sender_kind.input.safeParse(raw);
    if (!parsed.success) return null;
    const { sender, kind } = parsed.data;
    return {
      rule: await sealSender(db.mail.keys, "kind", sender),
      ids: kind === null ? [] : await db.mail.fromSender(db, sender),
    };
  },
  writes: true,
  // It changes the kind for every agent, so an agent needs the user's approval.
  tier: () => 2,
  inScope: () => true,
  run(ctx, input, prepared) {
    if (ctx.db.mail) {
      if (!prepared) throw new Error("Missing hosted sender");
      setHostedSenderKind(ctx.db, prepared.rule, input.kind, prepared.ids);
    } else if (input.kind === null) {
      deleteSenderKind(ctx.db, input.sender);
    } else {
      upsertSenderKind(ctx.db, input.sender, input.kind);
      updateMailsKindBySender(ctx.db, input.sender, input.kind);
    }
    recordAddressChange(ctx, null, null, "sender_kind_changed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};
