import { describe, expect, it } from "vitest";
import { FakeClock } from "../../../test/helpers/clock";
import { withDb } from "../../../test/helpers/db";
import {
  TEST_ADDRESS_DOMAIN,
  TEST_ENCRYPTION_KEY,
} from "../../../test/helpers/executor";
import { addressRow, agentRow } from "../../../test/helpers/rows";
import { FakeWaiter } from "../../../test/helpers/waiter";
import { sha256Hex } from "../../shared/crypto";
import {
  AddressId,
  CredentialId,
  LedgerEntryId,
  ViewRuleId,
  newId,
} from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import { insertCredential } from "../../store/agent-credentials";
import { insertAgent } from "../../store/agents";
import type { Db } from "../../store/db";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { hasSharedViewRule, insertViewRule } from "../../store/view-rules";
import { RateLimiter } from "../core/rate-limiter";
import { OPERATIONS } from "../core/registry";
import { executeOperation } from "../core/run-operation";

async function setupUnshareHarness(db: Db) {
  const clock = new FakeClock(1_700_000_000_000);
  const owner = agentRow({ name: "Owner" });
  const guestA = agentRow({ name: "GuestA" });
  const guestB = agentRow({ name: "GuestB" });
  const outsider = agentRow({ name: "Outsider" });
  for (const ag of [owner, guestA, guestB, outsider]) insertAgent(db, ag);

  const keys = {
    owner: "unshare-key-owner-0001",
    guestA: "unshare-key-guesta-001",
    guestB: "unshare-key-guestb-001",
    outsider: "unshare-key-outsider-1",
  };
  for (const [ag, key] of [
    [owner, keys.owner],
    [guestA, keys.guestA],
    [guestB, keys.guestB],
    [outsider, keys.outsider],
  ] as const) {
    insertCredential(db, {
      id: newId(CredentialId),
      agent_id: ag.id,
      method: "key",
      key_hash: await sha256Hex(key),
      oauth_client_id: null,
      app_name: null,
      app_key: null,
      consent_hash: null,
      created_at: clock.now(),
    });
  }

  const dedicated = addressRow({ address: "shared@agent.example.com" });
  const personal = addressRow({ kind: "personal", address: "me@gmail.com" });
  const deleted = addressRow({
    address: "deleted@agent.example.com",
    status: "deleted",
  });
  for (const addr of [dedicated, personal, deleted]) insertAddress(db, addr);

  insertLedgerEntry(db, {
    id: newId(LedgerEntryId),
    agent_id: owner.id,
    address_id: dedicated.id,
    service_id: null,
    source: "issued",
    registered_at: clock.now(),
  });
  insertViewRule(db, {
    id: newId(ViewRuleId),
    agent_id: owner.id,
    address_id: dedicated.id,
    sender: null,
    service_id: null,
    mail_kind: null,
    origin: "issued",
    origin_id: null,
    created_at: clock.now(),
  });
  for (const guest of [guestA, guestB]) {
    insertViewRule(db, {
      id: newId(ViewRuleId),
      agent_id: guest.id,
      address_id: dedicated.id,
      sender: null,
      service_id: null,
      mail_kind: null,
      origin: "shared",
      origin_id: null,
      created_at: clock.now(),
    });
  }

  const deps = {
    db,
    clock,
    rateLimiter: new RateLimiter(clock),
    operations: OPERATIONS,
    config: {
      address_domain: TEST_ADDRESS_DOMAIN,
      encryption_key: TEST_ENCRYPTION_KEY,
    },
    waiter: new FakeWaiter(clock),
  };

  const call = (key: string, input: unknown) =>
    executeOperation(deps, {
      channel: "mcp",
      credential: { method: "key", key },
      operation: "unshare_address",
      input,
    });

  return {
    owner,
    guestA,
    guestB,
    outsider,
    keys,
    dedicated,
    personal,
    deleted,
    call,
  };
}

describe("unshare_address", () => {
  it("removes only the caller's shared rule when called by a shared recipient", async () => {
    await withDb(async (db) => {
      const h = await setupUnshareHarness(db);
      const res = await h.call(h.keys.guestA, {
        address_id: h.dedicated.id,
        request_key: "unshare-guest-0001",
      });
      expect(res.kind === "result" && res.result).toMatchObject({
        status: "ok",
        message_id: "A23",
      });
      expect(hasSharedViewRule(db, h.guestA.id, h.dedicated.id)).toBe(false);
      expect(hasSharedViewRule(db, h.guestB.id, h.dedicated.id)).toBe(true);

      // Calling again with a new key after leaving returns not_found.
      const again = await h.call(h.keys.guestA, {
        address_id: h.dedicated.id,
        request_key: "unshare-guest-0002",
      });
      expect(again.kind === "result" && again.result.status).toBe("not_found");
    });
  });

  it("removes all shared rules when called by the owner", async () => {
    await withDb(async (db) => {
      const h = await setupUnshareHarness(db);
      const res = await h.call(h.keys.owner, {
        address_id: h.dedicated.id,
        request_key: "unshare-owner-0001",
      });
      expect(res.kind === "result" && res.result).toMatchObject({
        status: "ok",
        message_id: "A23",
      });
      expect(hasSharedViewRule(db, h.guestA.id, h.dedicated.id)).toBe(false);
      expect(hasSharedViewRule(db, h.guestB.id, h.dedicated.id)).toBe(false);
    });
  });

  it("returns not_found for outsiders, personal addresses, deleted addresses, and unknown IDs (SEC01)", async () => {
    await withDb(async (db) => {
      const h = await setupUnshareHarness(db);
      const outsiderRes = await h.call(h.keys.outsider, {
        address_id: h.dedicated.id,
        request_key: "unshare-out-0001",
      });
      expect(outsiderRes.kind === "result" && outsiderRes.result.status).toBe(
        "not_found",
      );

      for (const [idx, addressId] of [
        h.personal.id,
        h.deleted.id,
        newId(AddressId),
      ].entries()) {
        const res = await h.call(h.keys.owner, {
          address_id: addressId,
          request_key: `unshare-bad-000${idx}`,
        });
        expect(res.kind === "result" && res.result.status).toBe("not_found");
      }
    });
  });
});
