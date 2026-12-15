import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { setup, account, personal } from "./fixtures";
import { sweepErased } from "../../src/store/erasure";
import { sessionRoute, agentRoute } from "../../src/ops/auth/route";
import { directory, accountStatus } from "../../src/store/directory";
import { claimRecipient } from "../../src/store/address-routes";
import { storeName } from "../../src/store/data-store";
import { reserveIdentity } from "../../src/store/registration";
it("closes access immediately, retires aliases and resumes interrupted file deletion", async () => {
  await setup();
  const a = await account("a"),
    b = await account("b");
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const alias = "old@agent.example.com";
  expect(await claimRecipient(env, a.id, alias)).toBe(true);
  await directory(env)
    .db.prepare("INSERT INTO identities VALUES('alice',?,0,'v1','free')")
    .bind(a.id)
    .run();
  await env.FILES.put(a.id + "/out/private", "fixture");
  await env.FILES.put(b.id + "/file", "fixture");
  expect(await store.eraseClosed(a.id)).toBe(false);
  expect(await store.withdraw(b.token, a.id)).toBe(false);
  expect(await store.withdraw(a.token, a.id)).toBe(true);
  expect(await sessionRoute(env, a.token)).toBeNull();
  expect(await agentRoute(env, { method: "key", key: a.key })).toBeNull();
  expect(await claimRecipient(env, b.id, alias)).toBe(false);
  expect((await reserveIdentity(env, "alice", "free")).user_id).not.toBe(a.id);
  const outage = vi
    .spyOn(env.FILES, "delete")
    .mockRejectedValueOnce(Error("offline"));
  await sweepErased(env, 1);
  outage.mockRestore();
  expect(await accountStatus(env, a.id)).toBe("closed");
  await sweepErased(env, 60002);
  expect(await env.FILES.get(a.id + "/out/private")).toBeNull();
  await personal(a.id, (_, kv) =>
    expect(kv.get("data-key:v1")).toBeUndefined(),
  );
  await env.FILES.put(a.id + "/late", "fixture");
  await sweepErased(env, 1000000);
  await sweepErased(env, 2000000);
  expect(await env.FILES.get(a.id + "/late")).toBeNull();
  expect(await accountStatus(env, a.id)).toBeNull();
  expect(await env.FILES.get(b.id + "/file")).not.toBeNull();
  expect(await sessionRoute(env, b.token)).not.toBeNull();
});
