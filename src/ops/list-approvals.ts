// list_approvals: the requests waiting for the user, for the approval page.
// It says which agent asks, for what, about which service or sender and
// address, whether the sender was verified, and until when. It never holds
// a code's value: only the code's row is read, not decrypted.
// `about` asks for the agent's name of one request, decided or not, so the
// page can say whose request a message is about after a decision.
// See docs/04_design/02_internal/04_screen_detail.md「3-4. S04 承認」 and
// docs/04_design/01_external/04_crud.md「2-3. 権限と設定」
import { z } from "zod";
import type { ApprovalKind, ToolName } from "../shared/codes";
import { ApprovalId, CodeId } from "../shared/ids";
import { toIso } from "../shared/time";
import { findAddress } from "../store/addresses";
import { findAgent } from "../store/agents";
import {
  findApproval,
  listPendingApprovals,
  type ApprovalRow,
} from "../store/approval-requests";
import { findGivableCode } from "../store/codes";
import type { Db } from "../store/db";
import { findService } from "../store/services";
import { AddressId } from "../shared/ids";
import type { OperationDefinition } from "./operation";

const Input = z.strictObject({ about: ApprovalId.optional() });
type Input = z.infer<typeof Input>;

export type ApprovalItem = {
  approval_id: ApprovalId;
  agent_name: string;
  kind: ApprovalKind;
  /** The service, or the sender's domain when the service is not known. */
  service: string | null;
  address: string | null;
  /** For a code: whether its sender was verified. */
  sender_verified: boolean | null;
  operation: ToolName | null;
  /** What the operation would do: its input, without request_key. */
  details: { name: string; value: string }[];
  expires_at: string;
};

type Output = { approvals: ApprovalItem[]; about_agent: string | null };

export const listApprovals: OperationDefinition<Input, Output> = {
  name: "list_approvals",
  actors: ["user"],
  input: Input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    const approvals = listPendingApprovals(ctx.db, ctx.now).map((row) =>
      itemOf(ctx.db, row),
    );
    const about =
      input.about === undefined ? null : findApproval(ctx.db, input.about);
    return {
      status: "ok",
      data: {
        approvals,
        about_agent:
          about === null
            ? null
            : (findAgent(ctx.db, about.agent_id)?.name ?? null),
      },
      message_id: "A23",
    };
  },
};

function itemOf(db: Db, row: ApprovalRow): ApprovalItem {
  const base = {
    approval_id: row.id,
    agent_name: findAgent(db, row.agent_id)?.name ?? "",
    kind: row.kind,
    operation: row.operation,
    expires_at: toIso(row.expires_at),
  };
  if (row.kind === "code") {
    const codeId = CodeId.safeParse(row.target_id);
    const code = codeId.success ? findGivableCode(db, codeId.data) : null;
    return {
      ...base,
      service:
        code === null
          ? null
          : ((code.service_id === null
              ? null
              : findService(db, code.service_id)?.name) ??
            code.from_address.slice(code.from_address.lastIndexOf("@") + 1)),
      address:
        code === null
          ? null
          : (findAddress(db, code.address_id)?.address ?? null),
      sender_verified: code?.sender_verified ?? null,
      details: [],
    };
  }
  const input = z
    .record(z.string(), z.unknown())
    .safeParse(row.operation_input);
  const fields = input.success ? input.data : {};
  const addressId = AddressId.safeParse(fields.address_id);
  return {
    ...base,
    service: typeof fields.service === "string" ? fields.service : null,
    address: addressId.success
      ? (findAddress(db, addressId.data)?.address ?? null)
      : typeof fields.address === "string"
        ? fields.address
        : null,
    sender_verified: null,
    details: Object.entries(fields)
      .filter(
        ([name]) =>
          !["request_key", "service", "address_id", "address"].includes(name),
      )
      .map(([name, value]) => ({
        name,
        value: Array.isArray(value)
          ? value.map(String).join(", ")
          : String(value),
      })),
  };
}
