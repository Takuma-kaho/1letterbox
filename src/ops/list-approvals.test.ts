import { describe, expect, it } from "vitest";
import { z } from "zod";
import { onlyApprovalId } from "../../test/helpers/approvals";
import { codeSetup } from "../../test/helpers/codes";
import { withDb } from "../../test/helpers/db";

describe("list_approvals", () => {
  it("shows what an operation would do, without request_key, and names the agent of one request", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.agentCall("register_service", {
        service: "Example",
        address_id: t.addressId,
        sender_domains: ["example.com", "mail.example.net"],
        request_key: "key-more-domains",
      });
      const approvalId = onlyApprovalId(db);
      const listed = await t.userCall("list_approvals", { about: approvalId });
      const address = db.first(
        z.object({ address: z.string() }),
        "SELECT address FROM addresses WHERE id = ?",
        t.addressId,
      )?.address;
      return { listed, approvalId, address, agent: t.agent.name };
    });
    expect(outcome.listed).toMatchObject({
      kind: "result",
      result: {
        status: "ok",
        data: {
          approvals: [
            {
              approval_id: outcome.approvalId,
              agent_name: outcome.agent,
              kind: "operation",
              operation: "register_service",
              service: "Example",
              address: outcome.address,
              sender_verified: null,
              details: [
                {
                  name: "sender_domains",
                  value: "example.com, mail.example.net",
                },
              ],
            },
          ],
          about_agent: outcome.agent,
        },
      },
    });
    expect(JSON.stringify(outcome.listed)).not.toContain("key-more-domains");
  });

  it("is for the user only", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      return t.agentCall("list_approvals", {});
    });
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });
});
