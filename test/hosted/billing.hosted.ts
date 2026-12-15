import { it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { personal, setup } from "./fixtures";
import { billing, reflect, Snapshot } from "../../src/ops/settings/billing";
import { reserveIdentity, findIdentity } from "../../src/store/registration";
import { newId, UserId } from "../../src/shared/ids";
import { userRow } from "../helpers/rows";
import { insertUser } from "../../src/store/users";
import { closeAccount } from "../../src/store/erasure";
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
    await sync(paid);
    await sync(paid);
    await sync({ ...paid, plan: "free", revision: 1 });
    expect((await findIdentity(env, "contract"))?.plan).toBe("month");
    expect(kv.get("next-plan")).toMatchObject({ plan: "free" });
    await sync({
      ...paid,
      revision: 3,
      plan: "free",
      next: null,
      renewal: null,
    });
    expect((await findIdentity(env, "contract"))?.plan).toBe("free");
    await closeAccount(env, owner);
    await expect(sync({ ...paid, revision: 4 })).rejects.toThrow();
  });
});
