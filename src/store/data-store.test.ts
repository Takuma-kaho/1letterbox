// Store boundaries (SEC26). The shared Workers test deployment is self-hosted.
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { newId, UserId } from "../shared/ids";
import {
  getDataStore,
  openPersonalStore,
  storeName,
  tenantOf,
} from "./data-store";

it("keeps the same named store for upgrades", async () => {
  expect(tenantOf(env)).toEqual({ edition: "self-hosted" });
  expect(getDataStore(env).id.equals(env.DATA_STORE.idFromName("main"))).toBe(
    true,
  );
  expect(await openPersonalStore(env, newId(UserId))).toBeNull();
});

it("SEC26 isolates names and refuses unbound or mismatched stores", async () => {
  const a = newId(UserId),
    b = newId(UserId);
  const name = storeName({ edition: "hosted", user_id: a });
  expect(name).not.toBe("main");
  expect(name).not.toBe(storeName({ edition: "hosted", user_id: b }));
  const hosted = { ...env, EDITION: "hosted" };
  expect(() => getDataStore(hosted)).toThrow("Missing personal store");
  expect(await openPersonalStore(hosted, a)).toBeNull();
  expect(() => getDataStore(hosted)).toThrow("Missing personal store");
});
