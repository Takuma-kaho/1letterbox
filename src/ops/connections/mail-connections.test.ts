import { describe, expect, it } from "vitest";
import { approvalHarness } from "../../../test/helpers/approvals";
import { AGENT_OPERATIONS } from "../../../test/helpers/codes";
import { withDb } from "../../../test/helpers/db";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { agentRow } from "../../../test/helpers/rows";
import { FORWARD_SILENT_MS } from "../../shared/config";
import { encryptSecret, importSecretKey } from "../../shared/crypto";
import {
  PersonalSenderId,
  SendRuleId,
  newId,
  type AddressId,
} from "../../shared/ids";
import { SCREEN_API, screenResultSchema } from "../../shared/screen-api";
import { findAddress } from "../../store/addresses";
import { insertAgent, revokeAgent } from "../../store/agents";
import type { Db } from "../../store/db";
import {
  findMailConnectionByAddress,
  markConnectionReceived,
  type MailConnectionRow,
} from "../../store/mail-connections";
import {
  hasPersonalSender,
  insertPersonalSender,
} from "../../store/personal-senders";
import { insertSendRule, listSendRules } from "../../store/send-rules";
import { deleteViewRule, listViewRulesByAgent } from "../../store/view-rules";
import type { OperationOutcome } from "../core/run-operation";
import { CONFIRM_CODE_CONTEXT } from "./mail-connections";

const PERSONAL = "someone@personal.example";

function forwardData(outcome: OperationOutcome) {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  screenResultSchema("connect_mail").parse(outcome.result);
  return SCREEN_API.connect_mail.output.parse(outcome.result.data);
}

function connectionOf(db: Db, addressId: AddressId): MailConnectionRow {
  const row = findMailConnectionByAddress(db, addressId);
  if (row === null) throw new Error("No connection.");
  return row;
}

function connectedRules(
  db: Db,
  agentId: Parameters<typeof listViewRulesByAgent>[1],
) {
  return listViewRulesByAgent(db, agentId).filter(
    (r) => r.origin === "connected",
  );
}

describe("mail connections", () => {
  it("gives an unguessable forward address and lets every agent that is not revoked read the personal address", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const revoked = agentRow({ name: "Gone" });
      insertAgent(db, revoked);
      revokeAgent(db, revoked.id, 1);

      const data = forwardData(
        await t.userCall("connect_mail", {
          address: " Someone@Personal.Example ",
        }),
      );

      expect(data.status).toBe("waiting_confirm");
      expect(data.forward_address).toMatch(
        /^[a-z0-9]{24}@agent\.example\.com$/,
      );
      const address = findAddress(db, data.address_id);
      expect(address).toMatchObject({
        address: PERSONAL,
        kind: "personal",
        status: "active",
        mail_connection_id: data.connection_id,
      });
      expect(connectionOf(db, data.address_id)).toMatchObject({
        id: data.connection_id,
        mail_service: "gmail",
        forward_address: data.forward_address,
        status: "waiting_confirm",
        send_status: "not_connected",
      });
      expect(connectedRules(db, t.agent.id)).toMatchObject([
        { address_id: data.address_id, origin_id: data.connection_id },
      ]);
      expect(connectedRules(db, revoked.id)).toEqual([]);
    });
  });

  it("shows the same forward address when connecting again while it waits", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const first = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      const second = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      expect(second).toEqual(first);
      expect(connectedRules(db, t.agent.id)).toHaveLength(1);
    });
  });

  it("refuses an address on the address domain, where dedicated addresses are", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      for (const address of ["x@agent.example.com", "x@Agent.Example.com"]) {
        expect(await t.userCall("connect_mail", { address })).toMatchObject({
          kind: "result",
          result: {
            status: "invalid_input",
            message_params: { field: "address" },
          },
        });
      }
      expect(
        await t.userCall("connect_mail", { address: "not-an-address" }),
      ).toMatchObject({ kind: "result", result: { status: "invalid_input" } });
    });
  });

  it("lists connections and shows the confirmation code only while waiting for it", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const data = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      const key = await importSecretKey(TEST_ENCRYPTION_KEY);
      const sealed = await encryptSecret(
        key,
        "123456789",
        CONFIRM_CODE_CONTEXT,
      );
      db.run(
        "UPDATE mail_connections SET confirm_code = ? WHERE id = ?",
        new Uint8Array(sealed).buffer,
        data.connection_id,
      );

      const listed = await t.userCall("list_mail_connections", {});
      if (listed.kind !== "result") throw new Error("Expected a result.");
      screenResultSchema("list_mail_connections").parse(listed.result);
      expect(
        SCREEN_API.list_mail_connections.output.parse(listed.result.data),
      ).toEqual({
        connections: [
          expect.objectContaining({
            connection_id: data.connection_id,
            address: PERSONAL,
            forward_address: data.forward_address,
            status: "waiting_confirm",
            confirm_code: "123456789",
            confirm_link: null,
            last_received_at: null,
          }),
        ],
      });

      db.run(
        "UPDATE mail_connections SET status = 'connected' WHERE id = ?",
        data.connection_id,
      );
      const after = await t.userCall("list_mail_connections", {});
      if (after.kind !== "result") throw new Error("Expected a result.");
      expect(
        SCREEN_API.list_mail_connections.output.parse(after.result.data)
          .connections[0]?.confirm_code,
      ).toBeNull();
    });
  });

  it("shows Gmail's confirm link apart from a code", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const data = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      const link = "https://mail.google.com/mail/vf-%5Babc%5D-xyz";
      const key = await importSecretKey(TEST_ENCRYPTION_KEY);
      const sealed = await encryptSecret(key, link, CONFIRM_CODE_CONTEXT);
      db.run(
        "UPDATE mail_connections SET confirm_code = ? WHERE id = ?",
        new Uint8Array(sealed).buffer,
        data.connection_id,
      );
      const listed = await t.userCall("list_mail_connections", {});
      if (listed.kind !== "result") throw new Error("Expected a result.");
      expect(
        SCREEN_API.list_mail_connections.output.parse(listed.result.data)
          .connections[0],
      ).toMatchObject({ confirm_code: null, confirm_link: link });
    });
  });

  it("gives a new forward address and waits for the mail service to confirm it again", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const first = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      db.run(
        "UPDATE mail_connections SET status = 'connected', confirm_code = ? WHERE id = ?",
        new ArrayBuffer(4),
        first.connection_id,
      );

      const next = forwardData(
        await t.userCall("regenerate_forward_address", {
          address_id: first.address_id,
        }),
      );

      expect(next.forward_address).not.toBe(first.forward_address);
      expect(next.status).toBe("waiting_confirm");
      expect(connectionOf(db, first.address_id)).toMatchObject({
        forward_address: next.forward_address,
        status: "waiting_confirm",
        confirm_code: null,
      });
    });
  });

  it("disconnects, forgets how to send and who may send, and keeps the view rules", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const data = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      db.run(
        `UPDATE mail_connections SET status = 'connected', send_method = 'gmail_api',
          send_secret = ?, send_account = ?, send_status = 'connected' WHERE id = ?`,
        new ArrayBuffer(8),
        PERSONAL,
        data.connection_id,
      );
      insertPersonalSender(db, {
        id: newId(PersonalSenderId),
        agent_id: t.agent.id,
        address_id: data.address_id,
        allowed_at: 1,
      });
      insertSendRule(db, {
        id: newId(SendRuleId),
        agent_id: t.agent.id,
        scope: "personal",
        address_id: data.address_id,
        recipient: "friend@example.net",
        created_at: 1,
      });

      expect(
        await t.userCall("disconnect_mail", {
          address_id: data.address_id,
          request_key: "key-disc-01",
        }),
      ).toMatchObject({ kind: "result", result: { status: "ok" } });

      expect(connectionOf(db, data.address_id)).toMatchObject({
        status: "disconnected",
        send_method: null,
        send_secret: null,
        send_account: null,
        send_status: "not_connected",
      });
      expect(hasPersonalSender(db, t.agent.id, data.address_id)).toBe(false);
      expect(listSendRules(db, t.agent.id)).toEqual([]);
      expect(connectedRules(db, t.agent.id)).toHaveLength(1);
      expect(
        await t.userCall("regenerate_forward_address", {
          address_id: data.address_id,
        }),
      ).toMatchObject({ kind: "result", result: { status: "not_found" } });
    });
  });

  it("disconnects sending and forgets who may send, but keeps taking mail", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const data = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      db.run(
        `UPDATE mail_connections SET status = 'connected', send_method = 'gmail_api',
          send_secret = ?, send_account = ?, send_status = 'connected' WHERE id = ?`,
        new ArrayBuffer(8),
        PERSONAL,
        data.connection_id,
      );
      insertPersonalSender(db, {
        id: newId(PersonalSenderId),
        agent_id: t.agent.id,
        address_id: data.address_id,
        allowed_at: 1,
      });

      expect(
        await t.userCall("disconnect_sending", { address_id: data.address_id }),
      ).toMatchObject({ kind: "result", result: { status: "ok" } });

      expect(connectionOf(db, data.address_id)).toMatchObject({
        status: "connected",
        send_method: null,
        send_secret: null,
        send_account: null,
        send_status: "not_connected",
      });
      expect(hasPersonalSender(db, t.agent.id, data.address_id)).toBe(false);
    });
  });

  it("reconnects with a new forward address and does not bring back a removed view rule", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const first = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      const rule = connectedRules(db, t.agent.id)[0];
      if (rule === undefined) throw new Error("No rule.");
      deleteViewRule(db, t.agent.id, rule.id);
      await t.userCall("disconnect_mail", {
        address_id: first.address_id,
        request_key: "key-disc-02",
      });

      const again = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );

      expect(again.connection_id).toBe(first.connection_id);
      expect(again.address_id).toBe(first.address_id);
      expect(again.forward_address).not.toBe(first.forward_address);
      expect(again.status).toBe("waiting_confirm");
      expect(connectedRules(db, t.agent.id)).toEqual([]);
    });
  });

  it("does not let an agent connect or disconnect personal mail", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      for (const [operation, input] of [
        ["connect_mail", { address: PERSONAL }],
        ["list_mail_connections", {}],
      ] as const) {
        expect(await t.agentCall(operation, input)).toMatchObject({
          kind: "result",
          result: { status: "not_available" },
        });
      }
    });
  });

  it("warns on Home when forwarding stops arriving (W02) and when sending is cut off (W08)", async () => {
    await withDb(async (db) => {
      const t = await approvalHarness(db, AGENT_OPERATIONS);
      const data = forwardData(
        await t.userCall("connect_mail", { address: PERSONAL }),
      );
      const warnings = async () => {
        const summary = await t.userCall("get_home_summary", {});
        if (summary.kind !== "result") throw new Error("Expected a result.");
        screenResultSchema("get_home_summary").parse(summary.result);
        // W01 (no notification targets) is not what this test is about.
        return SCREEN_API.get_home_summary.output
          .parse(summary.result.data)
          .warnings.filter((w) => w.id !== "W01");
      };

      // Waiting for the confirmation is not "not arriving".
      expect(await warnings()).toEqual([]);

      markConnectionReceived(db, data.connection_id, t.clock.now());
      t.clock.advance(FORWARD_SILENT_MS);
      expect(await warnings()).toEqual([]);

      t.clock.advance(1);
      db.run(
        "UPDATE mail_connections SET send_status = 'expired' WHERE id = ?",
        data.connection_id,
      );
      expect(await warnings()).toEqual([
        {
          id: "W02",
          address_id: data.address_id,
          address: PERSONAL,
          mail_service: "gmail",
        },
        { id: "W08", address_id: data.address_id, address: PERSONAL },
      ]);

      // One forwarded mail clears W02 the next time the summary is read.
      markConnectionReceived(db, data.connection_id, t.clock.now());
      expect(await warnings()).toEqual([
        { id: "W08", address_id: data.address_id, address: PERSONAL },
      ]);
    });
  });
});
