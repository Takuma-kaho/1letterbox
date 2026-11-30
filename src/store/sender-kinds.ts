// The sender_kinds table: the kind the user set for mail from one sender.
// See docs/04_design/02_internal/01_data_structure.md「3-18. `sender_kinds`」
import { z } from "zod";
import { MAIL_KINDS, type MailKind } from "../shared/codes";
import type { Db } from "./db";

/** The kind set for a sender address (lower case), or null. */
export function findSenderKind(db: Db, sender: string): MailKind | null {
  return (
    db.first(
      z.object({ kind: z.enum(MAIL_KINDS) }),
      "SELECT kind FROM sender_kinds WHERE sender = ?",
      sender,
    )?.kind ?? null
  );
}
