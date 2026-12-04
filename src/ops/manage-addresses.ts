// Human-only address & ledger management operations for S02 (Addresses tab in
// S03 + cross-agent search popup): list_addresses, delete_address,
// transfer_address, share_address, unshare_agent_address, and set_sender_kind.
// See docs/04_design/01_external/04_crud.md「2-1. アドレスと台帳」「4」「5」 and
// docs/04_design/02_internal/04_screen_detail.md「3-6. S02 台帳」
import { z } from "zod";
import { sha256Hex } from "../shared/crypto";
import {
  AddressId,
  AuditLogId,
  CodeId,
  OutgoingMailId,
  ViewRuleId,
  newId,
  type AgentId,
  type ServiceId,
} from "../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenAddress,
  type ScreenOutput,
} from "../shared/screen-api";
import { toIso } from "../shared/time";
import {
  findAddress,
  findAddressOwner,
  insertRetiredAddress,
  listAddressesForAgent,
  listNonDeletedAddresses,
  markAddressDeleted,
  type AddressRow,
} from "../store/addresses";
import { findAgent } from "../store/agents";
import { ApprovalRow, decideApproval } from "../store/approval-requests";
import { insertAuditLog } from "../store/audit-logs";
import { deleteCodesByAddress, findCode } from "../store/codes";
import { deleteConfirmSetting } from "../store/confirm-settings";
import type { Db } from "../store/db";
import {
  agentUsesService,
  deleteLedgerEntriesByAddress,
  deleteLedgerEntry,
  findLedgerEntryFor,
  listLedgerEntriesByAddress,
  updateLedgerEntryAgent,
} from "../store/ledger-entries";
import { hideMailsByAddress } from "../store/mails";
import { deleteSenderKind, upsertSenderKind } from "../store/sender-kinds";
import {
  deleteServiceIfUnused,
  findService,
  listServiceDomains,
} from "../store/services";
import {
  deleteSharedViewRules,
  deleteViewRulesByAddress,
  hasSharedViewRule,
  insertViewRule,
  listSharedAgentsForAddress,
  transferAddressViewRules,
} from "../store/view-rules";
import { ENDED_RESULTS, endWaits } from "./approvals";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "./operation";

function recordAddressChange(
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

function isDedicatedLive(db: Db, addressId: AddressId): AddressRow | null {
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
  const fields = z
    .record(z.string(), z.unknown())
    .safeParse(approval.operation_input);
  return fields.success && fields.data.address_id === addressId;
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

function formatScreenAddress(db: Db, row: AddressRow): ScreenAddress {
  const entries = listLedgerEntriesByAddress(db, row.id);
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
    const rows =
      input.agent_id === undefined
        ? listNonDeletedAddresses(ctx.db)
        : listAddressesForAgent(ctx.db, input.agent_id);
    return {
      status: "ok",
      data: {
        addresses: rows.map((row) => formatScreenAddress(ctx.db, row)),
      },
      message_id: "A23",
    };
  },
};

type PreparedDelete = { address: string; hash: string } | null;

export const deleteAddress: OperationDefinition<
  ParsedScreenInput<"delete_address">,
  never,
  PreparedDelete
> = {
  name: "delete_address",
  actors: ["user"],
  input: SCREEN_API.delete_address.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) => isDedicatedLive(ctx.db, input.address_id) !== null,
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
    const serviceIds = new Set<ServiceId>();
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
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const transferAddress: OperationDefinition<
  ParsedScreenInput<"transfer_address">,
  never
> = {
  name: "transfer_address",
  actors: ["user"],
  input: SCREEN_API.transfer_address.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    if (isDedicatedLive(ctx.db, input.address_id) === null) return false;
    const ownerId = findAddressOwner(ctx.db, input.address_id);
    const target = findAgent(ctx.db, input.to_agent_id);
    return (
      ownerId !== null &&
      target !== null &&
      target.status !== "revoked" &&
      ownerId !== target.id
    );
  },
  run(ctx, input) {
    const ownerId = findAddressOwner(ctx.db, input.address_id);
    if (ownerId === null) return { status: "not_found", message_id: "A07" };

    cancelAddressApprovals(ctx, input.address_id, ownerId);
    ctx.db.run(
      "UPDATE outgoing_mails SET status = 'cancelled' WHERE from_address_id = ? AND agent_id = ? AND status = 'waiting'",
      input.address_id,
      ownerId,
    );

    const entries = listLedgerEntriesByAddress(ctx.db, input.address_id);
    const ownerEntries = entries.filter((e) => e.agent_id === ownerId);
    const movedServices = new Set<ServiceId>();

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
          input.to_agent_id,
          input.address_id,
          entry.service_id,
        );
        if (existingTarget !== null) {
          if (entry.source === "issued") {
            deleteLedgerEntry(ctx.db, existingTarget.id);
            updateLedgerEntryAgent(ctx.db, entry.id, input.to_agent_id);
          } else {
            deleteLedgerEntry(ctx.db, entry.id);
          }
          continue;
        }
      }
      updateLedgerEntryAgent(ctx.db, entry.id, input.to_agent_id);
    }

    transferAddressViewRules(
      ctx.db,
      input.address_id,
      ownerId,
      input.to_agent_id,
    );
    for (const serviceId of movedServices) {
      if (!agentUsesService(ctx.db, ownerId, serviceId)) {
        deleteConfirmSetting(ctx.db, ownerId, serviceId);
      }
    }

    recordAddressChange(
      ctx,
      input.address_id,
      input.to_agent_id,
      "address_transferred",
    );
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const shareAddress: OperationDefinition<
  ParsedScreenInput<"share_address">,
  never
> = {
  name: "share_address",
  actors: ["user"],
  input: SCREEN_API.share_address.input,
  writes: true,
  tier: () => 3,
  inScope(ctx, input) {
    if (isDedicatedLive(ctx.db, input.address_id) === null) return false;
    const ownerId = findAddressOwner(ctx.db, input.address_id);
    const target = findAgent(ctx.db, input.to_agent_id);
    return (
      target !== null && target.status !== "revoked" && ownerId !== target.id
    );
  },
  run(ctx, input) {
    if (!hasSharedViewRule(ctx.db, input.to_agent_id, input.address_id)) {
      insertViewRule(ctx.db, {
        id: newId(ViewRuleId),
        agent_id: input.to_agent_id,
        address_id: input.address_id,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "shared",
        origin_id: null,
        created_at: ctx.now,
      });
    }
    recordAddressChange(
      ctx,
      input.address_id,
      input.to_agent_id,
      "address_shared",
    );
    return { status: "ok", message_id: "I05" };
  },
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
  never
> = {
  name: "set_sender_kind",
  actors: ["user"],
  input: SCREEN_API.set_sender_kind.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    if (input.kind === null) {
      deleteSenderKind(ctx.db, input.sender);
    } else {
      upsertSenderKind(ctx.db, input.sender, input.kind);
    }
    recordAddressChange(ctx, null, null, "sender_kind_changed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};
