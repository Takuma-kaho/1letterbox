import { env } from "cloudflare:workers";
import { it, expect } from "vitest";
import { setup, account, api } from "./fixtures";
import { recipientOwner } from "../../src/store/directory";
import { SCREEN_API } from "../../src/shared/screen-api";
import { z } from "zod";
const parse = z.object({ data: SCREEN_API.connect_mail.output });
it("reserves isolated forwarding routes and enforces a shared connection limit", async () => {
  await setup();
  const a = await account("A"),
    b = await account("B");
  const connect = (token: string, address = "me@example.org") =>
    api(token, "connect_mail", { address }).then((r) => r.json());
  const row = parse.parse(await connect(a.token)).data;
  const { address_id, forward_address } = row;
  expect(await recipientOwner(env, forward_address)).toBe(a.id);
  expect(parse.parse(await connect(a.token)).data).toEqual(row);
  expect(await connect(a.token, "second@example.org")).toMatchObject({
    status: "address_limit",
    message_id: "E12",
  });
  const other = parse.parse(await connect(b.token)).data;
  expect(other.forward_address).not.toBe(forward_address);
  expect(await recipientOwner(env, other.forward_address)).toBe(b.id);
  expect(
    await (await api(a.token, "list_mail_connections")).json(),
  ).toMatchObject({ data: { limit: 1, connections: [{ address_id }] } });
  const change = parse.parse(
    await (
      await api(a.token, "regenerate_forward_address", { address_id })
    ).json(),
  ).data;
  expect(await recipientOwner(env, forward_address)).toBeNull();
  expect(await recipientOwner(env, change.forward_address)).toBe(a.id);
  expect(
    await (
      await api(a.token, "disconnect_mail", {
        address_id,
        request_key: "disconnect-mail-01",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(await recipientOwner(env, change.forward_address)).toBeNull();
  const next = parse.parse(await connect(a.token, "second@example.org")).data;
  expect(await recipientOwner(env, next.forward_address)).toBe(a.id);
  expect(await connect(a.token)).toMatchObject({ status: "address_limit" });
});
