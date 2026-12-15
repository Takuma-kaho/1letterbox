import { it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { setup, account, api } from "./fixtures";
import { recipientOwner } from "../../src/store/directory";
import { unused } from "../../src/store/address-routes";
import { storeName } from "../../src/store/data-store";
it("publishes one address per request, counts paused addresses, and retires deleted routes", async () => {
  await setup();
  const a = await account("issuer");
  const store = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const issue = (i: number) =>
    store.execute({
      channel: "mcp",
      operation: "create_address",
      input: { request_key: "address-" + i },
      credential: { method: "key", key: a.key },
    });
  const first = await issue(0);
  const { address, address_id } = z
    .object({
      result: z.object({
        data: z.object({ address: z.string(), address_id: z.string() }),
      }),
    })
    .parse(first).result.data;
  expect(await recipientOwner(env, address)).toBe(a.id);
  expect(await issue(0)).toEqual(first);
  expect(
    await (
      await api(a.token, "pause_address", {
        address_id,
        request_key: "pause-01",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  for (let i = 1; i < 5; i++)
    expect(await issue(i)).toMatchObject({ result: { status: "ok" } });
  expect(await issue(5)).toMatchObject({ result: { status: "address_limit" } });
  expect(
    await (
      await api(a.token, "delete_address", {
        address_id,
        request_key: "delete-1",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(await recipientOwner(env, address)).toBeNull();
  expect(await unused(env, address)).toBe(false);
  expect(await issue(0)).toMatchObject({ result: { status: "not_found" } });
  expect(await issue(6)).toMatchObject({ result: { status: "ok" } });
});
