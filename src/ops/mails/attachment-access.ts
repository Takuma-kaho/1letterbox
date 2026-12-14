// Whether a received attachment is given to an agent, asked for, or withheld.
// In order:
//   1. Files that must never be given (executables, content that does not
//      match the name) are withheld, whatever the rule.
//   2. The rule for the sender (its address first, then @domain). Without
//      one, the user is asked each time. "withhold" withholds.
//   3. The user approved the files of this mail: given.
//   4. Archives, mail from a sender that was not verified, and mail with
//      suspicious signs are asked for even when the rule gives files, as the
//      rule is about a sender that could otherwise be faked.
//   5. "provide" gives, "ask" asks.
// A file kept before v2 whose content was not checked yet is never given:
// get_attachment and send_mail check it first (markAttachmentChecked).
// See docs/04_design/02_internal/03_processing_logic.md「6-4. 受け取った添付ファイルを渡す（`get_attachment`）」
import type { AttachmentStatus } from "../../shared/codes";
import { isArchive, isBlockedAttachment } from "../../shared/file-safety";
import type { AgentId } from "../../shared/ids";
import { findAttachmentApproval } from "../../store/approval-requests";
import { findAttachmentRuleFor } from "../../store/attachment-rules";
import type { Db } from "../../store/db";
import type { AttachmentRow, MailRow } from "../../store/mails";

/** What decides the status: the agent, the mail, and the time. */
export type AttachmentScope = {
  db: Db;
  agentId: AgentId;
  mail: Pick<MailRow, "id" | "from_address" | "sender_verified" | "risk">;
  now: number;
};

/** Why a file is withheld, for the agent's next step. */
export type WithheldReason = "blocked" | "rule";

export type AttachmentAccess =
  | { status: Exclude<AttachmentStatus, "withheld"> }
  | { status: "withheld"; reason: WithheldReason };

export function attachmentAccess(
  scope: AttachmentScope,
  file: Pick<AttachmentRow, "name" | "type" | "blocked" | "checked">,
): AttachmentAccess {
  if (file.blocked !== null || isBlockedAttachment(file.name, file.type))
    return { status: "withheld", reason: "blocked" };
  const mode =
    findAttachmentRuleFor(scope.db, scope.agentId, scope.mail.from_address)
      ?.mode ?? "ask";
  if (mode === "withhold") return { status: "withheld", reason: "rule" };
  if (!file.checked) return { status: "needs_approval" };
  if (
    findAttachmentApproval(
      scope.db,
      scope.agentId,
      scope.mail.id,
      "approved",
      scope.now,
    ) !== null
  )
    return { status: "provided" };
  const trusted =
    scope.mail.sender_verified &&
    scope.mail.risk.length === 0 &&
    !isArchive(file.name, file.type);
  return mode === "provide" && trusted
    ? { status: "provided" }
    : { status: "needs_approval" };
}
