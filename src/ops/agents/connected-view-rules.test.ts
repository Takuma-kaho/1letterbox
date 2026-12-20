import { describe, expect, it } from "vitest";
import { approvalHarness } from "../../../test/helpers/approvals";
import { AGENT_OPERATIONS } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { mailRow } from "../../../test/helpers/rows";
import { sha256Hex } from "../../shared/crypto";
import { AddressId, AgentId, SessionId, newId } from "../../shared/ids";
import { SCREEN_API } from "../../shared/screen-api";
import type { Db } from "../../store/db";
import { insertMail } from "../../store/mails";
import { insertSession } from "../../store/sessions";
import { deleteViewRule, listViewRulesByAgent } from "../../store/view-rules";
import { connectAgentInStore } from "./connect-agent";
import type { OperationOutcome } from "../core/run-operation";

const PERSONAL = "someone@personal.example";

function connectedRules(db: Db, agentId: AgentId) {
  return listViewRulesByAgent(db, agentId).filter(
    (r) => r.origin === "connected",
  );
}

function connectionOf(outcome: OperationOutcome) {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  return SCREEN_API.connect_mail.output.parse(outcome.result.data);
}

function setStatus(db: Db, connectionId: string, status: string) {
  db.run(
    "UPDATE mail_connections SET status = ? WHERE id = ?",
    status,
    connectionId,
  );
}

describe("connected view rules", () => {
  it("lets an agent registered while an address is disconnected read it after it is reconnected", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const connection = connectionOf(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      setStatus(db, connection.connection_id, "disconnected");

      const registered = await t.userCall("register_agent", { name: "Late" });
      if (registered.kind !== "result") throw new Error("Expected a result.");
      const agentId = AgentId.parse(
        SCREEN_API.register_agent.output.parse(registered.result.data).agent_id,
      );

      expect(connectedRules(db, agentId)).toMatchObject([
        {
          address_id: connection.address_id,
          origin_id: connection.connection_id,
        },
      ]);
      await t.userCall("connect_mail", { address: PERSONAL });
      expect(connectedRules(db, agentId)).toHaveLength(1);
    });
  });

  it("lets an agent connected over OAuth read every personal address", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const connection = connectionOf(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      const token = "session-token-for-consent";
      insertSession(db, {
        id: newId(SessionId),
        token_hash: await sha256Hex(token),
        device_name: "Test",
        last_used_at: 0,
        expires_at: Number.MAX_SAFE_INTEGER,
      });
      const outcome = await connectAgentInStore(
        { db, clock: t.clock, edition: "self-hosted" },
        {
          session_token: token,
          consent_hash: "page",
          app: { app_name: "Muse", app_key: "host:muse.example" },
          agent: { kind: "new", name: "" },
        },
      );
      if (outcome.kind !== "ok") throw new Error("Expected a new agent.");
      const hosted = await connectAgentInStore(
        { db, clock: t.clock, edition: "hosted" },
        {
          session_token: token,
          consent_hash: "hosted",
          app: { app_name: "Example", app_key: "host:example.org" },
          agent: { kind: "new", name: "Hosted" },
        },
      );
      if (hosted.kind !== "ok") throw Error("Expected a hosted agent");
      expect(connectedRules(db, hosted.agent_id)).toEqual([]);
      expect(connectedRules(db, outcome.agent_id)).toMatchObject([
        {
          address_id: connection.address_id,
          origin_id: connection.connection_id,
        },
      ]);
    });
  });

  it("ST08: lets an agent read personal mail with only the connected rule, and not after the rule is removed", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const connection = connectionOf(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      setStatus(db, connection.connection_id, "connected");
      const mail = mailRow({
        address_id: AddressId.parse(connection.address_id),
        kind: "personal",
      });
      insertMail(db, mail);

      const listed = await t.agentCall("list_mails", {});
      expect(listed).toMatchObject({
        kind: "result",
        result: { status: "ok", data: { mails: [{ mail_id: mail.id }] } },
      });
      expect(
        await t.agentCall("read_mail", { mail_id: mail.id }),
      ).toMatchObject({ kind: "result", result: { status: "ok" } });

      const rule = connectedRules(db, t.agent.id)[0];
      if (rule === undefined) throw new Error("No rule.");
      deleteViewRule(db, t.agent.id, rule.id);

      expect(await t.agentCall("list_mails", {})).toMatchObject({
        kind: "result",
        result: { status: "ok", data: { mails: [] } },
      });
      expect(
        await t.agentCall("read_mail", { mail_id: mail.id }),
      ).toMatchObject({ kind: "result", result: { status: "not_found" } });
    });
  });
});
