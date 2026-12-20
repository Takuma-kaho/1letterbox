import { it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { personal, setup } from "./fixtures";
import {
  billing,
  confirmClosure,
  reflect,
  Snapshot,
} from "../../src/ops/settings/billing";
import { reserveIdentity, findIdentity } from "../../src/store/registration";
import { newId, UserId } from "../../src/shared/ids";
import { userRow } from "../helpers/rows";
import { insertUser } from "../../src/store/users";
import { closeAccount, requestWithdrawal } from "../../src/store/erasure";
it("orders snapshots, rejects mismatched accounts and never reopens closed accounts", async () => {
  await setup();
  const owner = (await reserveIdentity(env, "contract", "free")).user_id;
  const paid = Snapshot.parse({
    owner,
    plan: "month",
    revision: 2,
    renewal: 4102444800000,
    next: "free",
    paymentAction: false,
    processing: false,
  });
  const config = {
    ...env,
    BILLING: {
      fetch: () => Promise.resolve(Response.json({ snapshot: paid })),
    },
  };
  await expect(billing(config, newId(UserId), "read")).rejects.toThrow();
  await expect(
    billing(
      {
        ...env,
        BILLING: {
          fetch: () =>
            Promise.resolve(Response.json({ url: "https://example.org" })),
        },
      },
      owner,
      "portal",
    ),
  ).rejects.toThrow();
  await personal(owner, async (db, kv) => {
    insertUser(db, { ...userRow(), id: owner });
    const sync = (s: Snapshot) => reflect(config, owner, { db, kv }, s);
    await confirmClosure(env, owner, kv);
    kv.put("billing-linked", true);
    await expect(confirmClosure(env, owner, kv)).rejects.toThrow(
      "Billing unavailable",
    );
    await expect(confirmClosure(config, owner, kv)).rejects.toThrow(
      "Pending cancellation",
    );
    await sync(paid);
    await sync(paid);
    await sync({ ...paid, plan: "free", revision: 1 });
    expect((await findIdentity(env, "contract"))?.plan).toBe("month");
    expect(kv.get("next-plan")).toMatchObject({ plan: "free" });
    await sync({
      ...paid,
      revision: 3,
      processing: true,
      plan: "free",
      renewal: null,
      next: null,
    });
    expect((await findIdentity(env, "contract"))?.plan).toBe("month");
    expect(kv.get("next-plan")).toMatchObject({ plan: "free" });
    await sync({
      ...paid,
      revision: 4,
      plan: "free",
      next: null,
      renewal: null,
    });
    expect((await findIdentity(env, "contract"))?.plan).toBe("free");
    await expect(confirmClosure(env, owner, kv)).rejects.toThrow();
    await confirmClosure(
      {
        ...env,
        BILLING: {
          fetch: () => Promise.resolve(Response.json({ closed: true })),
        },
      },
      owner,
      kv,
    );
    await requestWithdrawal(env, owner);
    await closeAccount(env, owner);
    await expect(sync({ ...paid, revision: 5 })).rejects.toThrow();
  });
});

it("rejects cross-account payment details and unexpected card fields", async () => {
  const owner = newId(UserId);
  const read = (details: unknown) =>
    billing(
      {
        ...env,
        BILLING: { fetch: () => Promise.resolve(Response.json({ details })) },
      },
      owner,
      "details",
    );
  await expect(
    read({ owner: newId(UserId), card: null, invoices: [] }),
  ).rejects.toThrow();
  await expect(
    read({
      owner,
      card: {
        brand: "visa",
        last4: "1234",
        year: 2029,
        month: 9,
        extra: "unexpected",
      },
      invoices: [],
    }),
  ).rejects.toThrow();
  await expect(
    read({
      owner,
      card: null,
      invoices: [
        {
          at: 1234,
          cents: 700,
          period: "month",
          card: { brand: "visa", last4: "4242", fingerprint: "private" },
        },
      ],
    }),
  ).rejects.toThrow();
  await expect(
    read({ owner, card: null, invoices: [{ at: 1234, cents: 700 }] }),
  ).resolves.toMatchObject({ details: { invoices: [{ cents: 700 }] } });
});
