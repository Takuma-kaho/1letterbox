import { describe, expect, it } from "vitest";
import { z } from "zod";
import { withDb } from "../../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  agentCaller,
} from "../../../test/helpers/executor";
import { agentRow } from "../../../test/helpers/rows";
import { ADDRESSES_PER_AGENT } from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import { AddressId, CredentialId, newId, type AgentId } from "../../shared/ids";
import { insertAgent } from "../../store/agents";
import type { Db } from "../../store/db";
import { listLedgerEntriesByAddress } from "../../store/ledger-entries";
import { findServiceByName } from "../../store/services";
import { listViewRulesByAgent } from "../../store/view-rules";
import { createAddress } from "./create-address";
import type { OperationContext } from "../core/operation";

const ADDRESS_PATTERN = new RegExp(
  `^[a-z0-9]{10}@${TEST_ADDRESS_DOMAIN.replaceAll(".", "\\.")}$`,
);

const Created = z.object({
  result: z.object({
    data: z.object({ address_id: AddressId, address: z.string() }),
  }),
});

/** The address_id and address of a successful call. */
function dataOf(outcome: unknown) {
  return Created.parse(outcome).result.data;
}

describe("create_address", () => {
  it("creates a random address on the set domain, puts it in the ledger, and lets the agent read its mail", async () => {
    const [outcome, entries, rules] = await withDb(async (db) => {
      const caller = await agentCaller(db);
      const outcome = await caller.call("create_address", {
        request_key: "key-0001",
      });
      const { address_id } = dataOf(outcome);
      return [
        outcome,
        listLedgerEntriesByAddress(db, address_id),
        listViewRulesByAgent(db, caller.agent.id),
      ] as const;
    });
    const { address_id, address } = dataOf(outcome);
    expect(outcome).toMatchObject({
      result: { status: "ok", message_id: "A28" },
    });
    expect(AddressId.safeParse(address_id).success).toBe(true);
    expect(address).toMatch(ADDRESS_PATTERN);
    expect(entries).toMatchObject([
      { address_id, service_id: null, source: "issued" },
    ]);
    expect(rules).toMatchObject([
      {
        address_id,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "issued",
        origin_id: entries[0]?.id,
      },
    ]);
  });

  it("gives a different address each time", async () => {
    const addresses = await withDb(async (db) => {
      const caller = await agentCaller(db);
      const first = await caller.call("create_address", {
        request_key: "key-0001",
      });
      const second = await caller.call("create_address", {
        request_key: "key-0002",
      });
      return [dataOf(first).address, dataOf(second).address];
    });
    expect(addresses[0]).not.toBe(addresses[1]);
  });

  it("records the named service, and reuses it for the same name in another case", async () => {
    const [first, second, service] = await withDb(async (db) => {
      const caller = await agentCaller(db);
      const first = dataOf(
        await caller.call("create_address", {
          service: "  Netflix ",
          request_key: "key-0001",
        }),
      );
      const second = dataOf(
        await caller.call("create_address", {
          service: "netflix",
          request_key: "key-0002",
        }),
      );
      return [
        listLedgerEntriesByAddress(db, first.address_id),
        listLedgerEntriesByAddress(db, second.address_id),
        findServiceByName(db, "NETFLIX"),
      ] as const;
    });
    expect(service?.name).toBe("Netflix");
    expect(first[0]?.service_id).toBe(service?.id);
    expect(second[0]?.service_id).toBe(service?.id);
  });

  it("returns the first address again for a repeated request_key", async () => {
    const [first, second] = await withDb(async (db) => {
      const caller = await agentCaller(db);
      return [
        await caller.call("create_address", { request_key: "key-0001" }),
        await caller.call("create_address", { request_key: "key-0001" }),
      ];
    });
    expect(second).toEqual(first);
  });

  it("refuses a blank or too long service name", async () => {
    const outcomes = await withDb(async (db) => {
      const caller = await agentCaller(db);
      return [
        await caller.call("create_address", {
          service: "  ",
          request_key: "key-0001",
        }),
        await caller.call("create_address", {
          service: "x".repeat(101),
          request_key: "key-0002",
        }),
      ];
    });
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        result: {
          status: "invalid_input",
          message_params: { field: "service" },
        },
      });
  });

  it("returns address_limit at the limit, and counts only addresses that are not deleted", async () => {
    const [atLimit, afterDelete] = await withDb(async (db) => {
      const caller = await agentCaller(db);
      let last = "";
      for (let i = 0; i < ADDRESSES_PER_AGENT; i += 1) {
        last = dataOf(
          await caller.call("create_address", {
            request_key: `key-${String(i).padStart(4, "0")}`,
          }),
        ).address_id;
        // Stay under the rate limit.
        caller.clock.advance(2_000);
      }
      const atLimit = await caller.call("create_address", {
        request_key: "key-over-1",
      });
      db.run("UPDATE addresses SET status = 'deleted' WHERE id = ?", last);
      const afterDelete = await caller.call("create_address", {
        request_key: "key-over-2",
      });
      return [atLimit, afterDelete];
    });
    expect(atLimit).toMatchObject({
      result: { status: "address_limit", message_id: "A17" },
    });
    expect(afterDelete).toMatchObject({ result: { status: "ok" } });
  });

  it("counts the limit per agent", async () => {
    const outcome = await withDb(async (db) => {
      const other = agentRow();
      insertAgent(db, other);
      for (let i = 0; i < ADDRESSES_PER_AGENT; i += 1)
        await createDirectly(db, other.id, `full${String(i).padStart(6, "0")}`);
      const caller = await agentCaller(db);
      return caller.call("create_address", { request_key: "key-0001" });
    });
    expect(outcome).toMatchObject({ result: { status: "ok" } });
  });
});

describe("create_address candidates", () => {
  it("skips an address that is in use or was deleted before", async () => {
    const result = await withDb(async (db) => {
      const agent = agentRow();
      insertAgent(db, agent);
      await createDirectly(db, agent.id, "inuse00000");
      const retired = `retired000@${TEST_ADDRESS_DOMAIN}`;
      db.run(
        "INSERT INTO retired_addresses (address_hash, retired_at) VALUES (?, ?)",
        await sha256Hex(retired),
        1,
      );
      const candidates = await Promise.all(
        [
          `inuse00000@${TEST_ADDRESS_DOMAIN}`,
          retired,
          `fresh00000@${TEST_ADDRESS_DOMAIN}`,
        ].map(async (address) => ({ address, hash: await sha256Hex(address) })),
      );
      return db.transaction(() =>
        createAddress.run(
          agentContext(db, agent.id),
          { request_key: "key-0001" },
          candidates,
        ),
      );
    });
    expect("data" in result ? result.data?.address : null).toBe(
      `fresh00000@${TEST_ADDRESS_DOMAIN}`,
    );
  });

  it("fails when every candidate is taken", async () => {
    await withDb(async (db) => {
      const agent = agentRow();
      insertAgent(db, agent);
      await createDirectly(db, agent.id, "inuse00000");
      const address = `inuse00000@${TEST_ADDRESS_DOMAIN}`;
      const candidates = [{ address, hash: await sha256Hex(address) }];
      expect(() =>
        createAddress.run(
          agentContext(db, agent.id),
          { request_key: "key-0001" },
          candidates,
        ),
      ).toThrow("Every address candidate was taken.");
    });
  });

  it("makes lower-case candidates on the set domain", async () => {
    const candidates = await createAddress.prepare?.({
      address_domain: "Agent.Example.COM",
      encryption_key: "",
    });
    expect(candidates).toHaveLength(3);
    for (const candidate of candidates ?? []) {
      expect(candidate.address).toMatch(ADDRESS_PATTERN);
      expect(candidate.hash).toBe(await sha256Hex(candidate.address));
    }
  });

  it("fails when the domain is not set", async () => {
    await expect(
      createAddress.prepare?.({ address_domain: "", encryption_key: "" }),
    ).rejects.toThrow("The address domain is not set.");
  });
});

function agentContext(db: Db, agentId: AgentId): OperationContext {
  return {
    db,
    actor: {
      type: "agent",
      agent_id: agentId,
      credential_id: newId(CredentialId),
    },
    now: 1_000,
    limits: { edition: "self-hosted" },
    wake: () => undefined,
    notify: () => undefined,
  };
}

/** Add an address owned by an agent, without going through the operation. */
async function createDirectly(
  db: Db,
  agentId: AgentId,
  localPart: string,
): Promise<void> {
  const address = `${localPart}@${TEST_ADDRESS_DOMAIN}`;
  const candidates = [{ address, hash: await sha256Hex(address) }];
  createAddress.run(
    agentContext(db, agentId),
    { request_key: "key-direct" },
    candidates,
  );
}
