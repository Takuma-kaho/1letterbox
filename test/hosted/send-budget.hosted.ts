import { expect, it } from "vitest";
import { setup, account, personal, exampleLimits } from "./fixtures";
import { newId, OutgoingMailId } from "../../src/shared/ids";
import {
  atSendLimit,
  claimSend,
  dedicatedUsage,
} from "../../src/store/send-budget";

it("keeps one monthly account budget across deletion, retries and plan changes", async () => {
  await setup();
  const a = await account("a"),
    b = await account("b");
  const now = Date.UTC(2026, 11, 31, 23, 59, 59, 999);
  const id = newId(OutgoingMailId);
  await personal(a.id, (db) => {
    const limits = {
      ...exampleLimits,
      version: 1 as const,
      plan: "free" as const,
      monthly_dedicated_sends: 2,
    };
    const ctx = { db, now, limits: { edition: "hosted" as const, limits } };
    const send = () =>
      db.transaction(() => claimSend(ctx, newId(OutgoingMailId)));
    expect(claimSend(ctx, id)).toBe(true);
    expect(claimSend(ctx, id)).toBe(false);
    expect(send()).toBe(true);
    expect(send()).toBe(false);
    db.run("DELETE FROM outgoing_mails");
    expect(dedicatedUsage(db, now)).toBe(2);
    limits.monthly_dedicated_sends = 1;
    expect(atSendLimit(ctx)).toBe(true);
    limits.monthly_dedicated_sends = 3;
    expect(send()).toBe(true);
    ctx.now++;
    expect(dedicatedUsage(db, ctx.now)).toBe(0);
    expect(send()).toBe(true);
    expect(claimSend({ ...ctx, limits: { edition: "self-hosted" } }, id)).toBe(
      true,
    );
    expect(dedicatedUsage(db, ctx.now)).toBe(1);
  });
  await personal(b.id, (db) => expect(dedicatedUsage(db, now)).toBe(0));
});
