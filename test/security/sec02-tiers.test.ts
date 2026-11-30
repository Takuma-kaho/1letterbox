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
});
