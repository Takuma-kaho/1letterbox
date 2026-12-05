// SEC02: tier 2 operations do not run without an approval, and tools not in
// v1 cannot be called. See docs/05_development/00_test_plan.md「6-1. 項目一覧」
import { describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../../src/shared/codes";
import {
  addAgent,
  callTool,
  mcpRequest,
  rpcBody,
  toolNamesOf,
} from "../helpers/app";

const NOT_IN_V1 = [
  "delete_address",
  "transfer_address",
  "share_address",
  "set_sender_kind",
  "change_retention",
  "disconnect_mail",
];
const HUMAN_ONLY = [
  "approve",
  "reject",
  "rename_agent",
  "allow_personal_sender",
  "add_personal_send_rule",
  "connect_mail",
  "disconnect_sending",
  "resume_agent",
  "list_all_mails",
];

describe("SEC02 tools outside v1 and human-only operations", () => {
  it("SEC02 lists only v1 tools", async () => {
    const { key } = await addAgent();
    const body = await rpcBody(await mcpRequest("tools/list", {}, key));
    const names = toolNamesOf(body);
    for (const name of names) expect(TOOL_NAMES).toContain(name);
    for (const name of [...NOT_IN_V1, ...HUMAN_ONLY])
      expect(names).not.toContain(name);
  });

  it("SEC02 returns not_available when an agent calls a tool outside v1 or a human-only operation", async () => {
    const { key } = await addAgent();
    for (const name of [...NOT_IN_V1, ...HUMAN_ONLY]) {
      const body = await callTool(key, name, { request_key: "key-0001" });
      expect(body).toMatchObject({
        result: {
          isError: true,
          structuredContent: { status: "not_available" },
        },
      });
    }
  });

  it("SEC02 returns not_available when an agent attempts to widen permissions via change_permission", async () => {
    const { key } = await addAgent();
    const wideningCalls = [
      {
        item: "links",
        action: "set",
        value: { mode: "all" },
        request_key: "sec02-widen-01",
      },
      {
        item: "auth_mails",
        action: "set",
        value: { mode: "shown" },
        request_key: "sec02-widen-02",
      },
      {
        item: "daily_send_limit",
        action: "set",
        value: { limit: 100 },
        request_key: "sec02-widen-03",
      },
      {
        item: "send_attachment",
        action: "set",
        value: { mode: "within_range" },
        request_key: "sec02-widen-04",
      },
      {
        item: "send_rule",
        action: "add",
        value: { scope: "dedicated", recipient: "@example.com" },
        request_key: "sec02-widen-05",
      },
      {
        item: "view_rule",
        action: "add",
        value: { mail_kind: "notice" },
        request_key: "sec02-widen-06",
      },
    ];
    for (const args of wideningCalls) {
      const body = await callTool(key, "change_permission", args);
      expect(body).toMatchObject({
        result: {
          isError: true,
          structuredContent: { status: "not_available" },
        },
      });
    }
  });
});
