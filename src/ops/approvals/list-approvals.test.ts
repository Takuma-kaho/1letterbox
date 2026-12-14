import { describe, expect, it } from "vitest";
import { z } from "zod";
import { onlyApprovalId } from "../../../test/helpers/approvals";
import { codeSetup } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { agentRow } from "../../../test/helpers/rows";
import { insertAgent } from "../../store/agents";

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

  it("shows paused_at for resume_address and unpacks nested change_permission values", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      await t.userCall("pause_address", {
        address_id: t.addressId,
        request_key: "key-pause-01",
      });
      await t.agentCall("resume_address", {
        address_id: t.addressId,
        request_key: "key-resume-01",
      });
      await t.agentCall("change_permission", {
        item: "view_rule",
        action: "add",
        value: { address_id: t.addressId, mail_kind: "notice" },
        request_key: "key-perm-01",
      });
      return t.userCall("list_approvals", {});
    });
    const approvals = z
      .object({
        result: z.object({
          data: z.object({
            approvals: z.array(
              z.object({
                operation: z.string().nullable(),
                details: z.array(
                  z.object({ name: z.string(), value: z.string() }),
                ),
              }),
            ),
          }),
        }),
      })
      .parse(outcome).result.data.approvals;
    const byOperation = (name: string) =>
      approvals.find((a) => a.operation === name);
    expect(byOperation("resume_address")?.details.map((d) => d.name)).toContain(
      "paused_at",
    );
    expect(byOperation("change_permission")?.details).toEqual([
      { name: "item", value: "view_rule" },
      { name: "action", value: "add" },
      { name: "mail_kind", value: "notice" },
    ]);
    expect(JSON.stringify(outcome)).not.toContain("[object Object]");
  });

  it("lists the agents a transfer can go to, marking the one the agent named", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      const muse = agentRow({ name: "Muse" });
      const gone = agentRow({ name: "Gone", status: "revoked" });
      insertAgent(db, muse);
      insertAgent(db, gone);
      await t.agentCall("transfer_address", {
        address_id: t.addressId,
        to_agent_name: " muse ",
        request_key: "key-transfer-01",
      });
      const listed = await t.userCall("list_approvals", {});
      return { listed, museId: muse.id };
    });
    const approvals = z
      .object({
        result: z.object({
          data: z.object({
            approvals: z.array(
              z.object({
                agent_choices: z
                  .array(
                    z.object({
                      agent_id: z.string(),
                      name: z.string(),
                      suggested: z.boolean(),
                    }),
                  )
                  .optional(),
              }),
            ),
          }),
        }),
      })
      .parse(outcome.listed).result.data.approvals;
    expect(approvals[0]?.agent_choices).toEqual([
      { agent_id: outcome.museId, name: "Muse", suggested: true },
    ]);
  });

  it("marks no agent when more than one has the name the agent gave", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      insertAgent(db, agentRow({ name: "Muse" }));
      insertAgent(db, agentRow({ name: "muse" }));
      await t.agentCall("share_address", {
        address_id: t.addressId,
        to_agent_name: "Muse",
        request_key: "key-share-01",
      });
      return t.userCall("list_approvals", {});
    });
    const approvals = z
      .object({
        result: z.object({
          data: z.object({
            approvals: z.array(
              z.object({
                agent_choices: z.array(z.object({ suggested: z.boolean() })),
              }),
            ),
          }),
        }),
      })
      .parse(outcome).result.data.approvals;
    expect(approvals[0]?.agent_choices.map((c) => c.suggested)).toEqual([
      false,
      false,
    ]);
  });

  it("is for the user only", async () => {
    const outcome = await withDb(async (db) => {
      const t = await codeSetup(db);
      return t.agentCall("list_approvals", {});
    });
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });
});
