// The store queries get_code uses to decide where it may look.
import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { addressRow, agentRow } from "../../test/helpers/rows";
import {
  LedgerEntryId,
  ServiceId,
  ViewRuleId,
  newId,
  type AddressId,
  type AgentId,
} from "../shared/ids";
import { insertAddress } from "./addresses";
import { insertAgent } from "./agents";
import {
  confirmModeOf,
  insertConfirmSetting,
  listConfirmSettingsForAgent,
} from "./confirm-settings";
import type { Db } from "./db";
import {
  insertLedgerEntry,
  listAddressesForService,
  listAgentServicesAt,
} from "./ledger-entries";
import { findService, insertService } from "./services";
import { insertViewRule } from "./view-rules";

function agent(db: Db): AgentId {
  const row = agentRow();
  insertAgent(db, row);
  return row.id;
}

function address(
  db: Db,
  name: string,
  status: "active" | "deleted" = "active",
) {
  const row = addressRow({ address: `${name}@agent.example.com`, status });
  insertAddress(db, row);
  return row.id;
}

function service(db: Db, name: string): ServiceId {
  const id = newId(ServiceId);
  insertService(db, { id, name, created_at: 1_000 });
  return id;
}

function register(
  db: Db,
  agentId: AgentId,
  addressId: AddressId,
  serviceId: ServiceId | null,
) {
  insertLedgerEntry(db, {
    id: newId(LedgerEntryId),
    agent_id: agentId,
    address_id: addressId,
    service_id: serviceId,
    source: serviceId === null ? "issued" : "reported",
    registered_at: 1_000,
  });
}

describe("listAddressesForService", () => {
  it("gives the agent's own addresses and shared ones for the service, not deleted ones or others'", async () => {
    const found = await withDb((db) => {
      const me = agent(db);
      const owner = agent(db);
      const shop = service(db, "Shop");
      const mine = address(db, "mine");
      const gone = address(db, "gone", "deleted");
      const shared = address(db, "shared");
      const notShared = address(db, "notshared");
      register(db, me, mine, shop);
      register(db, me, gone, shop);
      register(db, owner, shared, shop);
      register(db, owner, notShared, shop);
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: me,
        address_id: shared,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "shared",
        origin_id: null,
        created_at: 1_000,
      });
      return {
        listed: listAddressesForService(db, me, shop).sort(),
        expected: [mine, shared].sort(),
      };
    });
    expect(found.listed).toEqual(found.expected);
  });
});

describe("listAgentServicesAt and confirmModeOf", () => {
  it("defaults registered services to none, on dedicated and personal addresses, and unregistered services to always", async () => {
    const found = await withDb((db) => {
      const me = agent(db);
      const shop = service(db, "Shop");
      const mail = service(db, "Mail");
      const bank = service(db, "Bank");
      const locked = service(db, "Locked");
      const dedicated = address(db, "at");
      const personal = addressRow({
        address: "owner@example.org",
        kind: "personal",
      });
      insertAddress(db, personal);
      register(db, me, dedicated, null);
      register(db, me, dedicated, shop);
      register(db, me, dedicated, locked);
      register(db, me, personal.id, mail);
      insertConfirmSetting(db, {
        agent_id: me,
        service_id: locked,
        mode: "always",
      });
      return {
        services: listAgentServicesAt(db, me, dedicated),
        shop: confirmModeOf(db, me, shop),
        mail: confirmModeOf(db, me, mail),
        bank: confirmModeOf(db, me, bank),
        locked: confirmModeOf(db, me, locked),
        listed: listConfirmSettingsForAgent(db, me),
        name: findService(db, bank)?.name,
        shopId: shop,
        lockedId: locked,
      };
    });
    expect(found.services.sort()).toEqual(
      [found.shopId, found.lockedId].sort(),
    );
    expect(found.shop).toBe("none");
    expect(found.mail).toBe("none");
    expect(found.bank).toBe("always");
    expect(found.locked).toBe("always");
    expect(found.listed).toEqual([
      { service_id: found.lockedId, service: "Locked", mode: "always" },
      expect.objectContaining({ service: "Mail", mode: "none" }),
      { service_id: found.shopId, service: "Shop", mode: "none" },
    ]);
    expect(found.name).toBe("Bank");
  });
});
