import { describe, expect, it } from "vitest";
import { onlyApprovalId } from "../../../test/helpers/approvals";
import { codeSetup } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { agentRow, mailRow } from "../../../test/helpers/rows";
import { z } from "zod";
import { sha256Hex } from "../../shared/crypto";
import { ApprovalId } from "../../shared/ids";
import { SCREEN_API, screenResultSchema } from "../../shared/screen-api";
import {
  findAddress,
  findAddressOwner,
  isRetiredAddress,
} from "../../store/addresses";
import { insertAgent } from "../../store/agents";
import { findApproval } from "../../store/approval-requests";
import { listLedgerEntriesByAddress } from "../../store/ledger-entries";
import { findMail, insertMail } from "../../store/mails";
import { findSenderKind } from "../../store/sender-kinds";
import { listViewRulesByAgent } from "../../store/view-rules";

describe("address and ledger management operations", () => {
  it("lists owned and shared addresses, shares/unshares individually and globally, and transfers ownership", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const ag2 = agentRow({ name: "Muse-2" });
      const ag3 = agentRow({ name: "Muse-3" });
      insertAgent(db, ag2);
      insertAgent(db, ag3);

      // Share with ag2 and ag3.
      await t.userCall("share_agent_address", {
        address_id: t.addressId,
        to_agent_id: ag2.id,
      });
      await t.userCall("share_agent_address", {
        address_id: t.addressId,
        to_agent_id: ag3.id,
      });

      // list_addresses(agent_id: ag2.id) includes the shared address.
      const ag2List = await t.userCall("list_addresses", { agent_id: ag2.id });
      if (ag2List.kind !== "result") throw new Error("expected list result");
      screenResultSchema("list_addresses").parse(ag2List.result);
      const ag2Data = SCREEN_API.list_addresses.output.parse(
        ag2List.result.data,
      );
      expect(ag2Data.addresses).toHaveLength(1);
      expect(ag2Data.addresses[0]?.shared_with.map((a) => a.agent_id)).toEqual(
        [ag2.id, ag3.id].sort((a, b) =>
          a === ag2.id ? -1 : b === ag2.id ? 1 : 0,
        ),
      );

      // Unshare only ag2; ag3 stays shared.
      await t.userCall("unshare_agent_address", {
        address_id: t.addressId,
        agent_id: ag2.id,
      });
      const afterOne = await t.userCall("list_addresses", {});
      if (afterOne.kind !== "result") throw new Error("expected list result");
      const oneData = SCREEN_API.list_addresses.output.parse(
        afterOne.result.data,
      );
      expect(oneData.addresses[0]?.shared_with.map((a) => a.agent_id)).toEqual([
        ag3.id,
      ]);

      // Create a pending approval for original owner, then transfer to ag2.
      await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["example.com", "extra.example.net"],
        request_key: "key-before-transfer",
      });
      const approvalId = onlyApprovalId(db);

      const moved = await t.userCall("transfer_agent_address", {
        address_id: t.addressId,
        to_agent_id: ag2.id,
      });
      expect(moved).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });
      expect(findAddressOwner(db, t.addressId)).toBe(ag2.id);
      expect(findApproval(db, approvalId)?.status).toBe("cancelled");
      // Previous owner lost its view rules on the address; ag3's shared rule remains.
      expect(
        listViewRulesByAgent(db, t.agent.id).filter(
          (r) => r.address_id === t.addressId,
        ),
      ).toHaveLength(0);
      expect(
        listViewRulesByAgent(db, ag3.id).filter(
          (r) => r.address_id === t.addressId && r.origin === "shared",
        ),
      ).toHaveLength(1);

      // Unshare all (omit agent_id) removes ag3 too.
      await t.userCall("unshare_agent_address", { address_id: t.addressId });
      expect(
        listViewRulesByAgent(db, ag3.id).filter(
          (r) => r.address_id === t.addressId,
        ),
      ).toHaveLength(0);
    });
  });

  it("deletes a dedicated address, retires its hash, hides mails, and cancels pending approvals", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const addr = findAddress(db, t.addressId);
      if (addr === null) throw new Error("expected address");
      const mail = mailRow({ address_id: t.addressId });
      insertMail(db, mail);

      await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["example.com", "extra.example.net"],
        request_key: "key-before-delete",
      });
      const approvalId = onlyApprovalId(db);
      // A request that names the address in its value, not at the top.
      await t.agentCall("change_permission", {
        item: "view_rule",
        action: "add",
        value: { address_id: t.addressId, mail_kind: "notice" },
        request_key: "key-perm-before-delete",
      });
      const permissionApproval = db.first(
        z.object({ id: ApprovalId }),
        "SELECT id FROM approval_requests WHERE operation = 'change_permission'",
      );

      const deleted = await t.userCall("delete_address", {
        address_id: t.addressId,
        request_key: "key-delete-01",
      });
      expect(deleted).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });

      expect(findAddress(db, t.addressId)?.status).toBe("deleted");
      expect(isRetiredAddress(db, await sha256Hex(addr.address))).toBe(true);
      expect(findMail(db, mail.id)?.hidden_from_agents).toBe(true);
      expect(findApproval(db, approvalId)?.status).toBe("cancelled");
      expect(
        permissionApproval === null
          ? null
          : findApproval(db, permissionApproval.id)?.status,
      ).toBe("cancelled");
      expect(listLedgerEntriesByAddress(db, t.addressId)).toHaveLength(0);

      // Deleted address is omitted from list_addresses.
      const listed = await t.userCall("list_addresses", {});
      if (listed.kind !== "result") throw new Error("expected list");
      expect(
        SCREEN_API.list_addresses.output.parse(listed.result.data).addresses,
      ).toHaveLength(0);
    });
  });

  it("lets the user unregister any reported service row, never issued rows, and sets/clears sender kinds", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.agentCall("register_service", {
        service: "Acme",
        address_id: t.addressId,
        sender_domains: ["acme.example"],
        request_key: "key-reg-acme",
      });

      const entries = listLedgerEntriesByAddress(db, t.addressId);
      const issued = entries.find((e) => e.source === "issued");
      const reported = entries.find((e) => e.source === "reported");
      if (issued === undefined || reported === undefined) {
        throw new Error("expected issued and reported rows");
      }

      // Issued row cannot be unregistered even by the user.
      const denyIssued = await t.userCall("unregister_service", {
        entry_id: issued.id,
        request_key: "screen-disposable-1",
      });
      expect(denyIssued).toMatchObject({
        kind: "result",
        result: { status: "not_found" },
      });

      // Reported row CAN be unregistered by the user.
      const okReported = await t.userCall("unregister_service", {
        entry_id: reported.id,
        request_key: "screen-disposable-2",
      });
      expect(okReported).toMatchObject({
        kind: "result",
        result: { status: "ok" },
      });

      // set_sender_kind upserts and clears.
      await t.userCall("set_sender_kind", {
        sender: "News@Example.COM",
        kind: "promo",
        request_key: "key-kind-01",
      });
      expect(findSenderKind(db, "news@example.com")).toBe("promo");
      await t.userCall("set_sender_kind", {
        sender: "News@Example.COM",
        kind: null,
        request_key: "key-kind-02",
      });
      expect(findSenderKind(db, "news@example.com")).toBeNull();
    });
  });

  it("adds, renames, updates domains, and removes services on an address while preserving ownership", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);

      // Add a second service on the dedicated address.
      const added = await t.userCall("add_address_service", {
        agent_id: t.agent.id,
        address_id: t.addressId,
        name: "Stripe",
        domains: ["stripe.com", "mail.stripe.com"],
      });
      if (added.kind !== "result") throw new Error("expected add result");
      const addedData = SCREEN_API.add_address_service.output.parse(
        added.result.data,
      );

      // Rename the service and replace its domains.
      const updated = await t.userCall("update_address_service", {
        entry_id: addedData.entry_id,
        name: "Stripe Billing",
        domains: ["billing.stripe.com"],
      });
      expect(updated).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });

      const listRes = await t.userCall("list_addresses", {
        agent_id: t.agent.id,
      });
      if (listRes.kind !== "result") throw new Error("expected list result");
      const addr = SCREEN_API.list_addresses.output.parse(listRes.result.data)
        .addresses[0];
      expect(addr?.services).toContainEqual(
        expect.objectContaining({
          entry_id: addedData.entry_id,
          name: "Stripe Billing",
          domains: ["billing.stripe.com"],
        }),
      );

      // Removing a reported service deletes the ledger entry.
      const removedReported = await t.userCall("remove_address_service", {
        entry_id: addedData.entry_id,
      });
      expect(removedReported).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });

      // Removing the service on an issued entry clears service_id without losing ownership!
      const issued = listLedgerEntriesByAddress(db, t.addressId).find(
        (e) => e.source === "issued",
      );
      if (issued === undefined) throw new Error("expected issued row");
      const removedIssued = await t.userCall("remove_address_service", {
        entry_id: issued.id,
      });
      expect(removedIssued).toMatchObject({
        kind: "result",
        result: { status: "ok", message_id: "I05" },
      });
      expect(findAddressOwner(db, t.addressId)).toBe(t.agent.id);
    });
  });

  it("refuses agent callers on human-only address operations", async () => {
    await withDb(async (db) => {
      const t = await codeSetup(db);
      const ops = [
        "list_addresses",
        "add_address_service",
        "update_address_service",
        "remove_address_service",
        "transfer_agent_address",
        "share_agent_address",
        "unshare_agent_address",
      ] as const;
      for (const op of ops) {
        const res = await t.agentCall(op, {});
        expect(res).toMatchObject({ result: { status: "not_available" } });
      }
    });
  });
});
