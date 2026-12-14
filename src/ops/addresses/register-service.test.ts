import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  approvalHarness,
  onlyApprovalId,
  requestIdOf,
} from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { addressRow, agentRow } from "../../../test/helpers/rows";
import { AddressId, LedgerEntryId, ViewRuleId, newId } from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import type { Db } from "../../store/db";
import { findLedgerEntry, insertLedgerEntry } from "../../store/ledger-entries";
import { findServiceByName, listServiceDomains } from "../../store/services";
import { insertViewRule } from "../../store/view-rules";
import { OPERATIONS } from "../core/registry";
import type { OperationOutcome } from "../core/run-operation";

const AGENT_OPERATIONS = [...OPERATIONS.values()].filter((op) =>
  op.actors.includes("agent"),
);

/** An agent (with the user on the screen) that creates an address through the tool. */
async function agentWithAddress(db: Db, service?: string) {
  const t = await approvalHarness(db, AGENT_OPERATIONS, agentRow());
  const created = z
    .object({ result: z.object({ data: z.object({ address_id: AddressId }) }) })
    .parse(
      await t.agentCall("create_address", {
        request_key: "key-create",
        ...(service === undefined ? {} : { service }),
      }),
    );
  return { ...t, addressId: created.result.data.address_id };
}

function entryIdOf(outcome: OperationOutcome): LedgerEntryId {
  return z
    .object({
      result: z.object({ data: z.object({ entry_id: LedgerEntryId }) }),
    })
    .parse(outcome).result.data.entry_id;
}

function domainsOf(db: Db, name: string): string[] {
  const service = findServiceByName(db, name);
  return service === null ? [] : listServiceDomains(db, service.id);
}

describe("register_service with the agent's own address", () => {
  it("records a new service and its domains, in lower case and without repeats", async () => {
    const outcome = await withDb(async (db) => {
      const t = await agentWithAddress(db);
      const result = await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["Mail.Example.com", "mail.example.com", "example.net"],
        request_key: "key-0001",
      });
      return {
        result,
        entry: findLedgerEntry(db, entryIdOf(result)),
        domains: domainsOf(db, "example"),
        addressId: t.addressId,
      };
    });
    expect(outcome.result).toMatchObject({
      result: { status: "ok", message_id: "A23" },
    });
    expect(outcome.entry).toMatchObject({
      address_id: outcome.addressId,
      source: "reported",
    });
    expect(outcome.domains).toEqual(["example.net", "mail.example.com"]);
  });

  it("gives the first domains to the service named in create_address, without asking, and returns that row", async () => {
    const outcome = await withDb(async (db) => {
      const t = await agentWithAddress(db, "Example");
      const result = await t.agentCall("register_service", {
        service: "example",
        address_id: t.addressId,
        sender_domains: ["example.com"],
        request_key: "key-0001",
      });
      return {
        result,
        entry: findLedgerEntry(db, entryIdOf(result)),
        domains: domainsOf(db, "Example"),
      };
    });
    expect(outcome.result).toMatchObject({ result: { status: "ok" } });
    expect(outcome.entry?.source).toBe("issued");
    expect(outcome.domains).toEqual(["example.com"]);
  });

  it("does not ask again for domains the service already has", async () => {
    const outcome = await withDb(async (db) => {
      const t = await agentWithAddress(db);
      const register = (requestKey: string) =>
        t.agentCall("register_service", {
          service: "Example",
          address_id: t.addressId,
          sender_domains: ["example.com"],
          request_key: requestKey,
        });
      const first = await register("key-0001");
      const second = await register("key-0002");
      return { first: entryIdOf(first), second: entryIdOf(second) };
    });
    expect(outcome.second).toBe(outcome.first);
  });

  it("SEC02 asks the user before adding a domain to a service that has some, and adds it once approved", async () => {
    const outcome = await withDb(async (db) => {
      const t = await agentWithAddress(db);
      await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["example.com"],
        request_key: "key-0001",
      });
      const waiting = await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["example.com", "evil.example.net"],
        request_key: "key-0002",
      });
      const before = domainsOf(db, "Example");
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const again = await t.agentCall("register_service", {
        request_id: requestIdOf(waiting),
      });
      return { waiting, before, again, after: domainsOf(db, "Example") };
    });
    expect(outcome.waiting).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
    expect(outcome.before).toEqual(["example.com"]);
    expect(outcome.again).toMatchObject({ result: { status: "ok" } });
    expect(outcome.after).toEqual(["evil.example.net", "example.com"]);
  });

  it("SEC02 asks the user before giving domains to a service another agent relies on", async () => {
    const outcome = await withDb(async (db) => {
      // Another agent named the service when it created an address, with no domains.
      await agentWithAddress(db, "Example");
      const me = await agentWithAddress(db);
      return me.agentCall("register_service", {
        service: "Example",
        address_id: me.addressId,
        sender_domains: ["example.com"],
        request_key: "key-0001",
      });
    });
    expect(outcome).toMatchObject({
      result: { status: "waiting_approval" },
    });
  });
});

describe("register_service with domains of another service", () => {
  for (const [title, domain] of [
    ["the same domain", "example.com"],
    ["a subdomain", "mail.example.com"],
    ["a parent domain", "example.com.au"],
  ] as const) {
    it(`SEC02 asks the user before a new service takes ${title} of another service`, async () => {
      const outcome = await withDb(async (db) => {
        const owner = await agentWithAddress(db);
        await owner.agentCall("register_service", {
          service: "Example",
          address_id: owner.addressId,
          sender_domains: [
            domain === "example.com.au" ? "mail.example.com.au" : "example.com",
          ],
          request_key: "key-owner",
        });
        const me = await agentWithAddress(db);
        const result = await me.agentCall("register_service", {
          service: "Lookalike",
          address_id: me.addressId,
          sender_domains: [domain],
          request_key: "key-0001",
        });
        return { result, domains: domainsOf(db, "Lookalike") };
      });
      expect(outcome.result).toMatchObject({
        result: { status: "waiting_approval" },
      });
      expect(outcome.domains).toEqual([]);
    });
  }

  it("does not ask for a new service whose domains overlap no other service", async () => {
    const outcome = await withDb(async (db) => {
      const owner = await agentWithAddress(db);
      await owner.agentCall("register_service", {
        service: "Example",
        address_id: owner.addressId,
        sender_domains: ["example.com"],
        request_key: "key-owner",
      });
      const me = await agentWithAddress(db);
      return me.agentCall("register_service", {
        service: "Other",
        address_id: me.addressId,
        // Only shares a suffix as text, not as a domain.
        sender_domains: ["notexample.com"],
        request_key: "key-0001",
      });
    });
    expect(outcome).toMatchObject({ result: { status: "ok" } });
  });
});

describe("register_service with a personal address", () => {
  it("SEC02 needs the user's approval for a personal address the agent can read", async () => {
    const outcome = await withDb(async (db) => {
      const t = await agentWithAddress(db);
      const personal = addressRow({
        address: "owner@example.org",
        kind: "personal",
      });
      insertAddress(db, personal);
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: t.agent.id,
        address_id: personal.id,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "connected",
        origin_id: null,
        created_at: 1_000,
      });
      return t.agentCall("register_service", {
        service: "Example",
        address: "Owner@Example.org",
        sender_domains: ["example.com"],
        request_key: "key-0001",
      });
    });
    expect(outcome).toMatchObject({ result: { status: "waiting_approval" } });
  });
});

describe("register_service, input", () => {
  for (const [title, input, field] of [
    ["both address_id and address", { address: "a@example.org" }, "address_id"],
    ["neither address_id nor address", { address_id: undefined }, "address_id"],
    ["no sender domains", { sender_domains: [] }, "sender_domains"],
    [
      "more than 10 sender domains",
      {
        sender_domains: Array.from(
          { length: 11 },
          (_, i) => `d${i}.example.com`,
        ),
      },
      "sender_domains",
    ],
    [
      "a domain that is not a domain",
      { sender_domains: ["not a domain"] },
      "sender_domains.0",
    ],
    [
      "a domain without a dot",
      { sender_domains: ["localhost"] },
      "sender_domains.0",
    ],
  ] as const) {
    it(`returns invalid_input for ${title}`, async () => {
      const outcome = await withDb(async (db) => {
        const t = await agentWithAddress(db);
        return t.agentCall("register_service", {
          service: "Example",
          address_id: t.addressId,
          sender_domains: ["example.com"],
          request_key: "key-0001",
          ...input,
        });
      });
      expect(outcome).toMatchObject({
        result: { status: "invalid_input", message_params: { field } },
      });
    });
  }
});

describe("SEC01 register_service stays within the agent's reach", () => {
  it("SEC01 returns not_found for another agent's address, a deleted one, or an unknown one", async () => {
    const outcome = await withDb(async (db) => {
      const other = await agentWithAddress(db);
      const me = await agentWithAddress(db);
      const deleted = addressRow({
        address: "gone@agent.example.com",
        status: "deleted",
      });
      insertAddress(db, deleted);
      const results = [];
      for (const addressId of [other.addressId, deleted.id, newId(AddressId)])
        results.push(
          await me.agentCall("register_service", {
            service: "Example",
            address_id: addressId,
            sender_domains: ["example.com"],
            request_key: `key-${addressId}`,
          }),
        );
      const approvals = db.all(
        z.object({ id: z.string() }),
        "SELECT id FROM approval_requests",
      );
      return { results, approvals: approvals.length };
    });
    for (const result of outcome.results)
      expect(result).toMatchObject({
        result: { status: "not_found", message_id: "A07" },
      });
    expect(outcome.approvals).toBe(0);
  });

  it("SEC01 returns not_found for a personal address whose view rules were removed, even with a ledger row there", async () => {
    const outcome = await withDb(async (db) => {
      const me = await agentWithAddress(db);
      const personal = addressRow({
        address: "owner@example.org",
        kind: "personal",
      });
      insertAddress(db, personal);
      insertLedgerEntry(db, {
        id: newId(LedgerEntryId),
        agent_id: me.agent.id,
        address_id: personal.id,
        service_id: null,
        source: "reported",
        registered_at: 1_000,
      });
      return me.agentCall("register_service", {
        service: "Example",
        address: "owner@example.org",
        sender_domains: ["example.com"],
        request_key: "key-0001",
      });
    });
    expect(outcome).toMatchObject({ result: { status: "not_found" } });
  });

  it("SEC01 returns not_found for a personal address the agent cannot read, and for a dedicated one given as text", async () => {
    const outcome = await withDb(async (db) => {
      const me = await agentWithAddress(db);
      insertAddress(
        db,
        addressRow({ address: "owner@example.org", kind: "personal" }),
      );
      const dedicated = z
        .string()
        .parse(
          db.first(
            z.object({ address: z.string() }),
            "SELECT address FROM addresses WHERE id = ?",
            me.addressId,
          )?.address,
        );
      return Promise.all(
        ["owner@example.org", dedicated].map((address, i) =>
          me.agentCall("register_service", {
            service: "Example",
            address,
            sender_domains: ["example.com"],
            request_key: `key-000${i}`,
          }),
        ),
      );
    });
    for (const result of outcome)
      expect(result).toMatchObject({ result: { status: "not_found" } });
  });
});
