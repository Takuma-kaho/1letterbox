// get_code: where it looks, waiting for a code, approvals, and the times.
// See docs/04_design/02_internal/03_processing_logic.md「6. 認証コードを渡す（`get_code`）」
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { onlyApprovalId, requestIdOf } from "../../../test/helpers/approvals";
import { codeSetup, dataOf } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import {
  CALL_WAIT_MS,
  CODE_AFTER_APPROVAL_MS,
  CODE_APPROVAL_TTL_MS,
} from "../../shared/config";
import { addressRow } from "../../../test/helpers/rows";
import {
  AddressId,
  LedgerEntryId,
  ServiceId,
  SessionId,
  ViewRuleId,
  newId,
  type AgentId,
} from "../../shared/ids";
import { insertAddress } from "../../store/addresses";
import { findCode } from "../../store/codes";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { insertService, insertServiceDomain } from "../../store/services";
import { insertViewRule } from "../../store/view-rules";
import { getCode } from "./get-code";
import { importSecretKey } from "../../shared/crypto";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { MailRow } from "../../store/mails";

const MINUTE = 60_000;

describe("get_code, a code that already arrived", () => {
  it("gives a verified code of a service set to no confirmation, then deletes it", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const code = await t.addCode({ value: "482913" });
      const result = await t.getCode();
      return { result, left: findCode(db, code.id), waits: t.waiter.waits };
    });
    expect(outcome.result).toEqual({
      kind: "result",
      result: {
        status: "ok",
        data: {
          kind: "code",
          value: "482913",
          received_at: "2026-11-30T00:00:00.000Z",
        },
        message_id: "A23",
      },
    });
    expect(outcome.left).toBeNull();
    expect(outcome.waits).toEqual([]);
  });

  it("looks back exactly 5 minutes before the call, and not 1 ms more", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      t.clock.advance(10 * MINUTE);
      await t.addCode({
        value: "111111",
        receivedAt: t.clock.now() - 5 * MINUTE - 1,
      });
      const old = await t.getCode();
      return { old };
    });
    // The 1 ms older code is not given; the call waits instead.
    expect(outcome.old).toMatchObject({
      result: { status: "waiting_arrival" },
    });
  });

  it("gives a code that arrived exactly 5 minutes before the call", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      t.clock.advance(10 * MINUTE);
      // A code past its own 5 minutes is expired; this one was kept longer.
      const code = await t.addCode({
        value: "222222",
        receivedAt: t.clock.now() - 5 * MINUTE,
      });
      db.run(
        "UPDATE codes SET expires_at = ? WHERE id = ?",
        t.clock.now() + 1,
        code.id,
      );
      return t.getCode();
    });
    expect(dataOf(outcome)).toMatchObject({ value: "222222" });
  });

  it("gives the code, not the link, when one mail has both, and deletes both", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const link = await t.addCode({
        value: "https://example.com/login?t=1",
        kind: "link",
      });
      const mail = db.first(
        MailRow,
        "SELECT * FROM mails WHERE id = ?",
        link.mail_id,
      );
      if (mail === null) throw new Error("No mail.");
      await t.addCode({ value: "333333", kind: "code", mail });
      const result = await t.getCode();
      return { result, link: findCode(db, link.id) };
    });
    expect(dataOf(outcome.result)).toMatchObject({
      kind: "code",
      value: "333333",
    });
    expect(outcome.link).toBeNull();
  });

  it("returns ambiguous with candidates when an address has codes of two services", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ value: "444444" });
      await t.addCode({ value: "555555", from: "noreply@other.example.net" });
      const first = await t.getCode({ address_id: t.addressId });
      const picked = await t.getCode({
        address_id: t.addressId,
        service: "other.example.net",
      });
      return { first, picked, waits: t.waiter.waits.length };
    });
    expect(outcome.first).toMatchObject({
      result: { status: "ambiguous", message_id: "A06" },
    });
    const candidates = z
      .object({
        candidates: z.array(
          z.object({ service: z.string(), received_at: z.string() }),
        ),
      })
      .parse(dataOf(outcome.first))
      .candidates.map((c) => c.service)
      .sort();
    expect(candidates).toEqual(["Example", "other.example.net"]);
    // On an exclusive dedicated address, a verified low-risk code from an
    // unregistered domain is returned without approval.
    expect(dataOf(outcome.picked)).toMatchObject({ value: "555555" });
  });

  it("prefers the service's own codes over codes of no known service", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ value: "666666", from: "noreply@unknown.example.org" });
      await t.addCode({ value: "777777" });
      return t.getCode();
    });
    expect(dataOf(outcome)).toMatchObject({ value: "777777" });
  });
});

describe("get_code, waiting for a code", () => {
  it("gives the code as soon as it arrives while the call waits", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      t.waiter.onWait = async (keys) => {
        t.clock.advance(5_000);
        await t.addCode({ value: "888888" });
        // The notify stage wakes the address.
        expect(keys).toContain(`address:${t.addressId}`);
        t.waiter.wake(`address:${t.addressId}`);
      };
      return t.getCode();
    });
    expect(dataOf(outcome)).toMatchObject({ value: "888888" });
  });

  it("returns waiting_arrival after CALL_WAIT_MS, then not_arrived 5 minutes after the first call", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const first = await t.getCode();
      const id = requestIdOf(first);
      const results = [first];
      // CALL_WAIT_MS (38s) per call; 7 full calls = 266s, and the 8th ends at 5 minutes (34s).
      for (let i = 0; i < 7; i++)
        results.push(await t.agentCall("get_code", { request_id: id }));
      return { results, ms: t.waiter.waits.map((w) => w.ms) };
    });
    expect(outcome.ms).toEqual([
      CALL_WAIT_MS,
      CALL_WAIT_MS,
      CALL_WAIT_MS,
      CALL_WAIT_MS,
      CALL_WAIT_MS,
      CALL_WAIT_MS,
      CALL_WAIT_MS,
      5 * MINUTE - 7 * CALL_WAIT_MS,
    ]);
    expect(
      outcome.results
        .slice(0, 7)
        .map((r) => r.kind === "result" && r.result.message_id),
    ).toEqual(["A01", "A14", "A14", "A14", "A14", "A14", "A14"]);
    expect(outcome.results.at(-1)).toMatchObject({
      result: { status: "not_arrived", message_id: "A03" },
    });
  });

  it("gives A02, not A14, when a code that needs approval arrives during a call again", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      const first = await t.getCode();
      await t.addCode({ value: "999999" });
      return t.agentCall("get_code", { request_id: requestIdOf(first) });
    });
    expect(outcome).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
  });
});

describe("get_code, approval", () => {
  it("gives verified low-risk codes on an exclusive dedicated address without approval by default", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.addCode({ value: "777111" });
      const registered = await t.getCode();
      await t.addCode({
        value: "777222",
        from: "auth@brand-new-mailer.example.org",
      });
      const unregistered = await t.getCode({ address_id: t.addressId });
      return { registered, unregistered };
    });
    expect(dataOf(outcome.registered)).toMatchObject({ value: "777111" });
    expect(dataOf(outcome.unregistered)).toMatchObject({ value: "777222" });
  });

  it("waits for approval when a service is explicitly set to always, keeps the code, and gives it once approved", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      const code = await t.addCode({ value: "246810" });
      const waiting = await t.getCode();
      const kept = findCode(db, code.id)?.expires_at;
      const askedAt = t.clock.now() - CALL_WAIT_MS;
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      const afterApproval = findCode(db, code.id)?.expires_at;
      const approvedAt = t.clock.now();
      const given = await t.agentCall("get_code", {
        request_id: requestIdOf(waiting),
      });
      return { waiting, kept, askedAt, afterApproval, approvedAt, given };
    });
    expect(outcome.waiting).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
    expect(outcome.kept).toBe(outcome.askedAt + CODE_APPROVAL_TTL_MS);
    expect(outcome.afterApproval).toBe(
      outcome.approvedAt + CODE_AFTER_APPROVAL_MS,
    );
    expect(dataOf(outcome.given)).toMatchObject({ value: "246810" });
    // The agent is told the user approved it.
    expect(outcome.given).toMatchObject({ result: { message_id: "A30" } });
  });

  it("gives the code within 10 minutes of the approval, and not 1 ms after", async () => {
    const outcome = await withDb(async (db) => {
      const results = [];
      for (const late of [CODE_AFTER_APPROVAL_MS - 1, CODE_AFTER_APPROVAL_MS]) {
        const t = await codeSetup(db, { confirm: "always" });
        await t.addCode({ value: "135790" });
        const waiting = await t.getCode();
        await t.userCall("approve", { approval_id: onlyApprovalId(db) });
        t.clock.advance(late);
        results.push(
          await t.agentCall("get_code", { request_id: requestIdOf(waiting) }),
        );
      }
      return results;
    });
    expect(dataOf(outcome[0] ?? { kind: "failed" })).toMatchObject({
      value: "135790",
    });
    expect(outcome[1]).toMatchObject({
      result: { status: "expired", message_id: "A05" },
    });
  });

  it("returns expired when nobody decides within 10 minutes", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      await t.addCode();
      const waiting = await t.getCode();
      t.clock.advance(CODE_APPROVAL_TTL_MS - CALL_WAIT_MS);
      return t.agentCall("get_code", { request_id: requestIdOf(waiting) });
    });
    expect(outcome).toMatchObject({
      result: { status: "expired", message_id: "A05" },
    });
  });

  it("does not give the code when the address was deleted before the approval", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      await t.addCode();
      const waiting = await t.getCode();
      db.run(
        "UPDATE addresses SET status = 'deleted' WHERE id = ?",
        t.addressId,
      );
      const screen = await t.userCall("approve", {
        approval_id: onlyApprovalId(db),
      });
      const again = await t.agentCall("get_code", {
        request_id: requestIdOf(waiting),
      });
      return { screen, again };
    });
    expect(outcome.screen).toMatchObject({
      result: { status: "not_found", message_id: "I14" },
    });
    expect(outcome.again).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });
});

describe("get_code, where it looks", () => {
  /** A personal address the agent can read, with "Example" registered there or not. */
  function personalAddress(
    db: Parameters<typeof codeSetup>[0],
    agentId: AgentId,
    serviceId: ServiceId | null,
  ): AddressId {
    const address = addressRow({
      address: "owner@example.org",
      kind: "personal",
    });
    insertAddress(db, address);
    insertViewRule(db, {
      id: newId(ViewRuleId),
      agent_id: agentId,
      address_id: address.id,
      sender: null,
      service_id: null,
      mail_kind: null,
      origin: "connected",
      origin_id: null,
      created_at: 1_000,
    });
    if (serviceId !== null)
      insertLedgerEntry(db, {
        id: newId(LedgerEntryId),
        agent_id: agentId,
        address_id: address.id,
        service_id: serviceId,
        source: "reported",
        registered_at: 1_000,
      });
    return address.id;
  }

  it("gives only codes of services the agent registered at a personal address", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const personal = personalAddress(db, t.agent.id, t.serviceId);
      await t.addCode({
        addressId: personal,
        value: "100001",
        from: "x@other.example.net",
      });
      const none = await t.getCode({ address_id: personal });
      await t.addCode({ addressId: personal, value: "100002" });
      const given = await t.getCode({ address_id: personal });
      return { none, given };
    });
    expect(outcome.none).toMatchObject({
      result: { status: "waiting_arrival" },
    });
    expect(dataOf(outcome.given)).toMatchObject({ value: "100002" });
  });

  it("gives a code at a personal address to the service the agent registered there, when another service matches the sender domain more closely", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const personal = personalAddress(db, t.agent.id, t.serviceId);
      // Another agent's service whose domain is a closer match: the first
      // match over all services would tie the code to it.
      const other = newId(ServiceId);
      insertService(db, { id: other, name: "Other", created_at: 1_000 });
      insertServiceDomain(db, {
        service_id: other,
        domain: "mail.example.com",
        added_at: 1_000,
      });
      const code = await t.addCode({
        addressId: personal,
        value: "100009",
        from: "no-reply@mail.example.com",
      });
      return {
        kept: code.service_id,
        given: await t.getCode({ address_id: personal }),
        other,
      };
    });
    expect(outcome.kept).toBe(outcome.other);
    expect(dataOf(outcome.given)).toMatchObject({ value: "100009" });
  });

  it("gives a verified code on a personal address once the service is registered there", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      const personal = personalAddress(db, t.agent.id, t.serviceId);
      await t.addCode({ addressId: personal, value: "100003" });
      return t.getCode({ address_id: personal });
    });
    expect(outcome).toMatchObject({
      result: { status: "ok", data: { value: "100003" } },
    });
  });

  it("still asks on a personal address when the user set the service to always", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      const personal = personalAddress(db, t.agent.id, t.serviceId);
      await t.addCode({ addressId: personal, value: "100004" });
      return t.getCode({ address_id: personal });
    });
    expect(outcome).toMatchObject({
      result: { status: "waiting_approval", message_id: "A02" },
    });
  });

  it("returns not_found for a personal address with nothing registered there", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      return t.getCode({
        address_id: personalAddress(db, t.agent.id, null),
      });
    });
    expect(outcome).toMatchObject({ result: { status: "not_found" } });
  });

  it("returns not_found for a service only another agent registered", async () => {
    const outcome = await withDb(async (db) => {
      const owner = await codeSetup(db, { confirm: "none" });
      await owner.agentCall("create_address", {
        service: "Only mine",
        request_key: "key-only-mine",
      });
      const other = await codeSetup(db, { confirm: "none" });
      return other.getCode({ service: "Only mine" });
    });
    expect(outcome).toMatchObject({ result: { status: "not_found" } });
  });

  it("needs approval on a shared dedicated address for a service only in another agent's ledger", async () => {
    const outcome = await withDb(async (db) => {
      const owner = await codeSetup(db, { confirm: "none" });
      const address = await owner.agentCall("create_address", {
        request_key: "key-bank-addr",
      });
      const sharedId = z
        .object({
          result: z.object({ data: z.object({ address_id: AddressId }) }),
        })
        .parse(address).result.data.address_id;
      await owner.agentCall("register_service", {
        service: "Bank",
        address_id: sharedId,
        sender_domains: ["bank.example.org"],
        request_key: "key-bank",
      });
      const me = await codeSetup(db, { confirm: "none" });
      insertViewRule(db, {
        id: newId(ViewRuleId),
        agent_id: me.agent.id,
        address_id: sharedId,
        sender: null,
        service_id: null,
        mail_kind: null,
        origin: "shared",
        origin_id: null,
        created_at: 1_000,
      });
      await me.addCode({
        addressId: sharedId,
        from: "no-reply@bank.example.org",
      });
      return me.getCode({ address_id: sharedId });
    });
    expect(outcome).toMatchObject({ result: { status: "waiting_approval" } });
  });

  it("returns ambiguous when codes of two services arrive while it waits", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const first = await t.getCode({ address_id: t.addressId });
      await t.addCode({ value: "200001" });
      await t.addCode({ value: "200002", from: "x@other.example.net" });
      const again = await t.agentCall("get_code", {
        request_id: requestIdOf(first),
      });
      const later = await t.agentCall("get_code", {
        request_id: requestIdOf(first),
      });
      return { again, later };
    });
    for (const result of [outcome.again, outcome.later])
      expect(result).toMatchObject({ result: { status: "ambiguous" } });
  });

  it("returns not_found when the address is deleted while it waits for a code", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const first = await t.getCode();
      db.run(
        "UPDATE addresses SET status = 'deleted' WHERE id = ?",
        t.addressId,
      );
      return t.agentCall("get_code", { request_id: requestIdOf(first) });
    });
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });

  it("does not give an approved code once the address is deleted", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      await t.addCode();
      const waiting = await t.getCode();
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      db.run(
        "UPDATE addresses SET status = 'deleted' WHERE id = ?",
        t.addressId,
      );
      return t.agentCall("get_code", { request_id: requestIdOf(waiting) });
    });
    expect(outcome).toMatchObject({
      result: { status: "not_found", message_id: "A07" },
    });
  });
});

describe("get_code, guards", () => {
  it("is never in scope for a person, and keeps a result without data as it is", async () => {
    const key = await importSecretKey(TEST_ENCRYPTION_KEY);
    await withDb((db) => {
      const ctx = {
        db,
        actor: { type: "user" as const, session_id: newId(SessionId) },
        now: 1_000,
        limits: { edition: "self-hosted" as const },
        wake: () => undefined,
        notify: () => undefined,
      };
      const input = { service: "Example", request_key: "key-0001" };
      expect(getCode.inScope(ctx, input)).toBe(false);
      expect(() => getCode.run(ctx, input, key)).toThrow();
    });
    expect(
      getCode.writes &&
        getCode.storedResult({ status: "not_found", message_id: "A07" }),
    ).toEqual({ status: "not_found", message_id: "A07" });
  });
});

describe("get_code, review fixes", () => {
  it("gives each candidate's address, so picking one from a service-only call works", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      await t.addCode({ value: "300001", from: "x@a.example.net" });
      await t.addCode({ value: "300002", from: "x@b.example.net" });
      const first = await t.getCode();
      const candidates = z
        .object({
          candidates: z.array(
            z.object({ service: z.string(), address_id: AddressId }),
          ),
        })
        .parse(dataOf(first)).candidates;
      const pick = candidates.find((c) => c.service === "a.example.net");
      if (pick === undefined) throw new Error("No candidate.");
      const picked = await t.getCode({
        address_id: pick.address_id,
        service: pick.service,
      });
      return { first, pick, picked, addressId: t.addressId };
    });
    expect(outcome.first).toMatchObject({ result: { status: "ambiguous" } });
    expect(outcome.pick.address_id).toBe(outcome.addressId);
    // On an exclusive dedicated address, picking a verified candidate returns it directly.
    expect(dataOf(outcome.picked)).toMatchObject({ value: "300001" });
  });

  it("fails before deleting anything when the encryption key is broken", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, {
        confirm: "none",
        encryptionKey: "not-a-key",
      });
      const code = await t.addCode();
      const result = await t.getCode();
      return { result, left: findCode(db, code.id) };
    });
    expect(outcome.result).toEqual({ kind: "failed" });
    expect(outcome.left).not.toBeNull();
  });

  it("keeps a later expiry when the user approves", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "always" });
      const code = await t.addCode();
      await t.getCode();
      const later = t.clock.now() + 3 * CODE_AFTER_APPROVAL_MS;
      db.run("UPDATE codes SET expires_at = ? WHERE id = ?", later, code.id);
      await t.userCall("approve", { approval_id: onlyApprovalId(db) });
      return { expires: findCode(db, code.id)?.expires_at, later };
    });
    expect(outcome.expires).toBe(outcome.later);
  });
});

describe("get_code, a personal address no longer readable", () => {
  it("SEC01 gives nothing from a personal address whose view rules were removed, even with the service registered there", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db, { confirm: "none" });
      const personal = addressRow({
        address: "owner@example.org",
        kind: "personal",
      });
      insertAddress(db, personal);
      insertLedgerEntry(db, {
        id: newId(LedgerEntryId),
        agent_id: t.agent.id,
        address_id: personal.id,
        service_id: t.serviceId,
        source: "reported",
        registered_at: 1_000,
      });
      await t.addCode({ addressId: personal.id, value: "400001" });
      const byAddress = await t.getCode({ address_id: personal.id });
      const byService = await t.getCode();
      return { byAddress, byService };
    });
    expect(outcome.byAddress).toMatchObject({
      result: { status: "not_found" },
    });
    // By service it looks only at the agent's own dedicated address.
    expect(outcome.byService).toMatchObject({
      result: { status: "waiting_arrival" },
    });
  });
});
