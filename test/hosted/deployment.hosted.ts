// Exercise both binding selections in the same process. No external resources.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { sessionRoute, agentRoute } from "../../src/ops/auth/route";
import { resolveRoute, recipientRoute } from "../../src/store/directory";
import {
  DataStore,
  openPersonalStore,
  storeName,
  tenantOf,
} from "../../src/store/data-store";
import { personal } from "./fixtures";
import { insertUser } from "../../src/store/users";
import { userRow } from "../helpers/rows";
import { frameKey } from "../../src/store/personal-key";
import { filesFor } from "../../src/store/personal-files";
import { accountLimits } from "../../src/store/limits";
import { newId, UserId } from "../../src/shared/ids";

it("keeps existing bindings when the deployment has no hosted configuration", async () => {
  const legacy: Env = { ...env, ENCRYPTION_KEY: btoa("e".repeat(32)) };
  delete legacy.EDITION;
  delete legacy.HOSTED_APP_ORIGIN;
  delete legacy.HOSTED_DB;
  delete legacy.HOSTED_ROUTE_KEY;
  delete legacy.HOSTED_WRAP_KEY;
  delete legacy.HOSTED_LINK_KEY;
  expect(await sessionRoute(legacy, null)).toBe(legacy);
  expect(await agentRoute(legacy, null)).toBe(legacy);
  expect(await resolveRoute(legacy, "session", null, 1)).toBe(legacy);
  expect(await recipientRoute(legacy, "unused@example.net")).toBe(legacy);
  expect(await frameKey(legacy)).toBe(legacy.ENCRYPTION_KEY);
  expect(filesFor(legacy)).toBe(legacy.FILES);
  expect(storeName(tenantOf(legacy))).toBe("main");
  expect(await accountLimits(legacy, tenantOf(legacy), 1)).toEqual({
    edition: "self-hosted",
  });
  // A populated personal store must not be adopted under legacy bindings.
  const id = newId(UserId);
  await personal(id, (db) => insertUser(db, { ...userRow(), id }));
  expect(await openPersonalStore(legacy, id)).toBeNull();
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: id }),
  );
  await runInDurableObject(stub, (hosted, state) => {
    expect(hosted.belongsTo(id)).toBe(true);
    expect(new DataStore(state, legacy).belongsTo(id)).toBe(false);
  });
  expect(() => filesFor(env)).toThrow();
  await expect(frameKey(env)).rejects.toThrow();
});
