// An agent with one dedicated address of its own, for tests of reading mail.
import { z } from "zod";
import { AddressId, randomPart } from "../../src/shared/ids";
import type { Db } from "../../src/store/db";
import { insertMail, type MailRow } from "../../src/store/mails";
import { agentCaller } from "./executor";
import { agentRow, mailRow } from "./rows";

/** An agent with one address of its own, created through the tool. */
export async function agentWithAddress(
  db: Db,
  agentOverrides: Parameters<typeof agentRow>[0] = {},
) {
  const caller = await agentCaller(
    db,
    agentRow(agentOverrides),
    `key-${randomPart(16)}`,
  );
  const created = z
    .object({ result: z.object({ data: z.object({ address_id: AddressId }) }) })
    .parse(await caller.call("create_address", { request_key: "key-0001" }));
  const addressId = created.result.data.address_id;
  const add = (overrides: Partial<MailRow> = {}) => {
    const row = mailRow({ address_id: addressId, ...overrides });
    insertMail(db, row);
    return row;
  };
  return { caller, addressId, add };
}
