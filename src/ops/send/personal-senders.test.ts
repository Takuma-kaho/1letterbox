import { describe, expect, it } from "vitest";
import { approvalHarness } from "../../../test/helpers/approvals";
import { AGENT_OPERATIONS } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { SCREEN_API, screenResultSchema } from "../../shared/screen-api";
import { hasPersonalSender } from "../../store/personal-senders";
import { listSendRulesForPersonalAddress } from "../../store/send-rules";
import type { OperationOutcome } from "../core/run-operation";

const PERSONAL = "someone@personal.example";

function statusOf(outcome: OperationOutcome): string {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  return outcome.result.status;
}

async function connectedAddress(
  t: Awaited<ReturnType<typeof approvalHarness>>,
) {
  const outcome = await t.userCall("connect_mail", { address: PERSONAL });
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  screenResultSchema("connect_mail").parse(outcome.result);
  return SCREEN_API.connect_mail.output.parse(outcome.result.data).address_id;
}

describe("personal senders", () => {
  it("lets an agent send from a connected personal address, and shows it on the agent", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const addressId = await connectedAddress(t);
      const allow = { agent_id: t.agent.id, address_id: addressId };

      expect(statusOf(await t.userCall("allow_personal_sender", allow))).toBe(
        "ok",
      );
      // Allowing again changes nothing.
      expect(statusOf(await t.userCall("allow_personal_sender", allow))).toBe(
        "ok",
      );
      expect(hasPersonalSender(db, t.agent.id, addressId)).toBe(true);

      const agent = await t.userCall("get_agent", { agent_id: t.agent.id });
      if (agent.kind !== "result") throw new Error("Expected a result.");
      expect(
        SCREEN_API.get_agent.output.parse(agent.result.data).personal_senders,
      ).toEqual([{ address_id: addressId, address: PERSONAL }]);
    });
  });

  it("refuses a personal address whose mail is disconnected", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const addressId = await connectedAddress(t);
      await t.userCall("disconnect_mail", {
        address_id: addressId,
        request_key: "key-disc-01",
      });

      expect(
        statusOf(
          await t.userCall("allow_personal_sender", {
            agent_id: t.agent.id,
            address_id: addressId,
          }),
        ),
      ).toBe("not_found");
      expect(hasPersonalSender(db, t.agent.id, addressId)).toBe(false);
    });
  });

  it("widens the range only for an allowed address, and stopping drops the range", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const addressId = await connectedAddress(t);
      const rule = {
        agent_id: t.agent.id,
        address_id: addressId,
        recipient: "@friend.example",
      };

      expect(statusOf(await t.userCall("add_personal_send_rule", rule))).toBe(
        "not_found",
      );

      await t.userCall("allow_personal_sender", {
        agent_id: t.agent.id,
        address_id: addressId,
      });
      expect(statusOf(await t.userCall("add_personal_send_rule", rule))).toBe(
        "ok",
      );
      expect(
        listSendRulesForPersonalAddress(db, t.agent.id, addressId).map(
          (r) => r.recipient,
        ),
      ).toEqual(["@friend.example"]);

      expect(
        statusOf(
          await t.userCall("change_agent_permission", {
            agent_id: t.agent.id,
            item: "personal_sender",
            action: "remove",
            value: { address_id: addressId },
          }),
        ),
      ).toBe("ok");
      expect(hasPersonalSender(db, t.agent.id, addressId)).toBe(false);
      // Allowing it again starts with no range.
      await t.userCall("allow_personal_sender", {
        agent_id: t.agent.id,
        address_id: addressId,
      });
      expect(
        listSendRulesForPersonalAddress(db, t.agent.id, addressId),
      ).toEqual([]);
    });
  });
});
