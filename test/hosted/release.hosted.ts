import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { account, api, personal, setup, putMailFile } from "./fixtures";
import { directory } from "../../src/store/directory";
import { reflect, type Snapshot } from "../../src/ops/settings/billing";
import { storeName } from "../../src/store/data-store";
import { agentRoute } from "../../src/ops/auth/route";
import { HostedLimits } from "../../src/shared/limits";

it("keeps paid limits and access isolated through an interrupted downgrade, renewal and withdrawal", async () => {
  await setup();
  const a = await account("same"),
    b = await account("same");
  const { db } = directory(env);
  await db
    .prepare("INSERT INTO identities VALUES('release',?,0,'v1','free')")
    .bind(a.id)
    .run();
  const config = {
    ...env,
    BILLING: { fetch: () => Promise.reject(Error("Unexpected external call")) },
  };
  const sync = (revision: number, plan: Snapshot["plan"]) =>
    personal(a.id, (db, kv) =>
      reflect(
        config,
        a.id,
        { db, kv },
        {
          owner: a.id,
          revision,
          plan,
          renewal: plan === "free" ? null : 4102444800000,
          next: null,
          processing: false,
          paymentAction: false,
        },
      ),
    );
  const limits = async (id: string) =>
    HostedLimits.parse(
      JSON.parse(
        (await db
          .prepare("SELECT limits_json FROM accounts WHERE user_id=?")
          .bind(id)
          .first<string>("limits_json")) ?? "null",
      ),
    );
  await putMailFile(a.id, a.id + "/out/release", "release-private-content");
  const raw = await env.FILES.get(a.id + "/out/release");
  expect(raw).not.toBeNull();
  expect(new TextDecoder().decode(await raw?.arrayBuffer())).not.toContain(
    "release-private-content",
  );
  await sync(1, "month");
  expect((await limits(a.id)).monthly_dedicated_sends).toBe(1000);
  await db.exec(
    "CREATE TRIGGER release_outage BEFORE UPDATE OF limits_json ON accounts BEGIN SELECT RAISE(ABORT,'offline'); END;",
  );
  await expect(sync(2, "free")).rejects.toThrow();
  expect((await limits(a.id)).retention_days).toBe(365);
  await db.exec("DROP TRIGGER release_outage");
  await sync(2, "free");
  expect((await limits(a.id)).retention_days).toBe(30);
  await sync(3, "year");
  await sync(2, "free");
  expect((await limits(a.id)).retention_days).toBe(365);
  expect((await limits(b.id)).retention_days).toBe(30);
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  expect((await api(a.token)).status).toBe(200);
  expect(await store.withdraw(a.token, a.id)).toBe(true);
  expect((await api(a.token)).status).toBe(401);
  expect(await agentRoute(env, { method: "key", key: a.key })).toBeNull();
  expect((await api(b.token)).status).toBe(200);
});
