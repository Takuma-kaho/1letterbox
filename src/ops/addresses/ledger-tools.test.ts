// list_ledger and unregister_service.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { approvalHarness } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { agentRow } from "../../../test/helpers/rows";
import { AddressId, LedgerEntryId, ViewRuleId, newId } from "../../shared/ids";
import { insertConfirmSetting } from "../../store/confirm-settings";
import type { Db } from "../../store/db";
import { findLedgerEntry } from "../../store/ledger-entries";
import { findServiceByName, listServiceDomains } from "../../store/services";
import { insertViewRule } from "../../store/view-rules";
import { OPERATIONS } from "../core/registry";
import type { OperationOutcome } from "../core/run-operation";

const AGENT_OPERATIONS = [...OPERATIONS.values()].filter((op) =>
  op.actors.includes("agent"),
);

async function agent(db: Db) {
  const t = await approvalHarness(db, AGENT_OPERATIONS, agentRow());
  let keys = 0;
  const call = (operation: string, input: Record<string, unknown> = {}) =>
    t.agentCall(operation, { request_key: `key-${keys++}-call`, ...input });
  const createAddress = async (service?: string) =>
    z
      .object({
        result: z.object({ data: z.object({ address_id: AddressId }) }),
      })
      .parse(
        await call("create_address", service === undefined ? {} : { service }),
      ).result.data.address_id;
  const register = async (addressId: AddressId, service: string) =>
    entryIdOf(
      await call("register_service", {
        service,
        address_id: addressId,
        sender_domains: [`${service.toLowerCase()}.example.com`],
      }),
    );
  return { ...t, call, createAddress, register };
}

function entryIdOf(outcome: OperationOutcome): LedgerEntryId {
  return z
    .object({
      result: z.object({ data: z.object({ entry_id: LedgerEntryId }) }),
    })
    .parse(outcome).result.data.entry_id;
}

describe("list_ledger", () => {
  it("lists the agent's own rows and the rows of addresses shared with it", async () => {
    const outcome = await withDb(async (db) => {
      const me = await agent(db);
      const mine = await me.createAddress();
      await me.register(mine, "Shop");
      const owner = await agent(db);
      const theirs = await owner.createAddress("Bank");
      const hidden = await owner.createAddress("Secret");
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: me.agent.id,
        address_id: theirs,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "shared",
        origin_id: null,
        created_at: 1_000,
      });
      const listed = await me.agentCall("list_ledger", {});
      return { listed, mine, theirs, hidden };
    });
    const entries = z
      .object({
        result: z.object({
          data: z.object({
            entries: z.array(z.record(z.string(), z.unknown())),
          }),
        }),
      })
      .parse(outcome.listed).result.data.entries;
    // Rows made at the same time come in ID order, so sort to compare.
    expect(
      entries
        .map((e) => [e.service, e.address_id, e.role, e.kind, e.status])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ).toEqual(
      [
        [null, outcome.mine, "owner", "dedicated", "active"],
        ["Shop", outcome.mine, "owner", "dedicated", "active"],
        ["Bank", outcome.theirs, "shared", "dedicated", "active"],
      ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
    expect(entries[0]?.registered_at).toBe("2026-11-30T00:00:00.000Z");
  });
});

describe("unregister_service", () => {
  it("removes a reported row, its confirm setting, and the service once nothing uses it", async () => {
    const outcome = await withDb(async (db) => {
      const me = await agent(db);
      const address = await me.createAddress();
      const entry = await me.register(address, "Shop");
      const service = findServiceByName(db, "Shop");
      if (service === null) throw new Error("No service.");
      insertConfirmSetting(db, {
        agent_id: me.agent.id,
        service_id: service.id,
        mode: "none",
      });
      const result = await me.call("unregister_service", { entry_id: entry });
      return {
        result,
        entry: findLedgerEntry(db, entry),
        mode: modeOf(db, me.agent.id, service.id),
        service: findServiceByName(db, "Shop"),
        domains: listServiceDomains(db, service.id),
      };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "ok", message_id: "A23" },
    });
    expect(outcome.entry).toBeNull();
    // No row means "always" again.
    expect(outcome.mode).toBeNull();
    expect(outcome.service).toBeNull();
    expect(outcome.domains).toEqual([]);
  });

  it("keeps the confirm setting and the service while the agent uses it at another address", async () => {
    const outcome = await withDb(async (db) => {
      const me = await agent(db);
      const first = await me.register(await me.createAddress(), "Shop");
      await me.register(await me.createAddress(), "Shop");
      const service = findServiceByName(db, "Shop");
      if (service === null) throw new Error("No service.");
      insertConfirmSetting(db, {
        agent_id: me.agent.id,
        service_id: service.id,
        mode: "none",
      });
      await me.call("unregister_service", { entry_id: first });
      return {
        mode: modeOf(db, me.agent.id, service.id),
        service: findServiceByName(db, "Shop"),
      };
    });
    expect(outcome.mode).toBe("none");
    expect(outcome.service).not.toBeNull();
  });

  it("returns not_found for the row made when the address was created", async () => {
    const outcome = await withDb(async (db) => {
      const me = await agent(db);
      await me.createAddress("Shop");
      const issued = z
        .object({ id: LedgerEntryId })
        .parse(
          db.first(
            z.object({ id: LedgerEntryId }),
            "SELECT id FROM ledger_entries",
          ),
        );
      return {
        result: await me.call("unregister_service", { entry_id: issued.id }),
        still: findLedgerEntry(db, issued.id),
      };
    });
    expect(outcome.result).toMatchObject({ result: { status: "not_found" } });
    expect(outcome.still).not.toBeNull();
  });

  it("SEC01 returns not_found for another agent's row", async () => {
    const outcome = await withDb(async (db) => {
      const owner = await agent(db);
      const entry = await owner.register(await owner.createAddress(), "Shop");
      const me = await agent(db);
      return {
        result: await me.call("unregister_service", { entry_id: entry }),
        still: findLedgerEntry(db, entry),
      };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
    expect(outcome.still).not.toBeNull();
  });
});

/** The stored confirm mode, or null when there is no row ("always"). */
function modeOf(db: Db, agentId: string, serviceId: string): string | null {
  return (
    db.first(
      z.object({ mode: z.string() }),
      "SELECT mode FROM confirm_settings WHERE agent_id = ? AND service_id = ?",
      agentId,
      serviceId,
    )?.mode ?? null
  );
}
