import { describe, expect, it } from "vitest";
import { approvableOperation } from "../../../test/helpers/approvals";
import { OPERATIONS } from "../../ops/core/registry";
import { listTools } from "./tools";

describe("listTools", () => {
  it("lets a tool that can wait take request_id alone", () => {
    const { op } = approvableOperation();
    const [tool] = listTools(new Map([[op.name, op]]));
    expect(tool?.inputSchema).toMatchObject({
      type: "object",
      properties: {
        request_key: { type: "string" },
        address_id: { type: "string" },
        request_id: { type: "string" },
      },
      description:
        "To continue a call that returned request_id, pass only request_id. Otherwise required: request_key, address_id.",
    });
    expect(tool?.inputSchema).not.toHaveProperty("required");
  });

  it("never lists human-only operations", () => {
    const names = listTools(OPERATIONS).map((tool) => tool.name);
    expect(names).not.toContain("approve");
    expect(names).not.toContain("reject");
  });
});
