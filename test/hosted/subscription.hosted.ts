import { it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { personal, setup } from "./fixtures";
import { stage } from "../../src/store/registration";
import { enroll } from "../../src/ops/auth/hosted";
import {
  subscription,
  nextCycle,
  accountInfo,
} from "../../src/ops/settings/subscription";
import { tenantOf } from "../../src/store/data-store";
import { sessionRoute } from "../../src/ops/auth/route";

it("keeps test reservations reversible and never enables production checkout", async () => {
  await setup();
  const result = await enroll(
    env,
    await stage(env, {
      provider: "github",
      key: "abc",
      email: "me@example.org",
      back: "/",
    }),
    { accepted: true, plan: "free" },
    { browser: "Test", trusted: null, locale: "ja" },
  );
  if (!("token" in result) || !result.token) throw Error("Missing session");
  const token = result.token;
  const scoped = await sessionRoute(env, token);
  if (!scoped) throw Error("No session");
  const tenant = tenantOf(scoped);
  if (tenant.edition !== "hosted") throw Error("No tenant");
  expect(await accountInfo(env, token)).toMatchObject({
    plan: "free",
    email: "me@example.org",
    test: false,
    passkey: false,
  });
  await personal(tenant.user_id, async (db, kv) => {
    const run = (change: unknown, test = true) =>
      subscription(
        test ? { ...env, HOSTED_TEST_PLANS: "enabled" } : env,
        tenant.user_id,
        { db, kv },
        token,
        change,
      );
    const upgrade = { from: "free", to: "month", confirmed: true };
    await expect(run(upgrade, false)).rejects.toThrow();
    expect(await run(upgrade)).toMatchObject({
      plan: "month",
      limits: { agents: null },
    });
    await expect(run(upgrade)).rejects.toThrow();
    const change = { from: "month", to: "year", confirmed: true };
    expect(await run(change)).toMatchObject({
      plan: "month",
      pending: { plan: "year" },
    });
    const down = { ...change, to: "free" };
    await expect(run(down)).rejects.toThrow();
    const keep = { agents: [], addresses: [], connections: [] };
    await expect(
      run({ ...down, keep: { ...keep, agents: ["unknown"] } }),
    ).rejects.toThrow();
    expect(await run({ ...down, keep })).toMatchObject({
      plan: "month",
      pending: { plan: "free", keep },
    });
    expect(await run({ ...change, to: null })).toMatchObject({
      plan: "month",
      pending: null,
    });
  });
});
it("clamps renewal days without drifting after February", () => {
  const start = Date.UTC(2028, 0, 31);
  expect(nextCycle(start, false, start)).toBe(Date.UTC(2028, 1, 29));
  expect(nextCycle(start, false, Date.UTC(2028, 2, 1))).toBe(
    Date.UTC(2028, 2, 31),
  );
  expect(nextCycle(Date.UTC(2028, 1, 29), true, Date.UTC(2028, 2, 1))).toBe(
    Date.UTC(2029, 1, 28),
  );
});
