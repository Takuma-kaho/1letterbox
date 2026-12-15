// list_mails: an agent lists the mails it may read, newest first. The sender
// and subject are written by the sender, so they are given inside
// mail_content, the same as the body. When verification mails are hidden
// from the agent, the result says so and points at get_code.
// See docs/04_design/01_external/06_data_exchange.md「3-2. メールの一覧の1件」 and
// docs/04_design/02_internal/03_processing_logic.md「4. 見せる範囲の判定」
import { z } from "zod";
import { MAIL_KINDS } from "../../shared/codes";
import { AddressId, MailId } from "../../shared/ids";
import { systemClock } from "../../shared/clock";
import { IsoTime, toIso } from "../../shared/time";
import { findAgent } from "../../store/agents";
import { listVisibleMails } from "../../store/mails";
import { isAddressInView } from "../../store/view-rules";
import { Cursor, Limit, encodeCursor } from "../core/inputs";
import { waitingCodes, type WaitingCode } from "./get-code";
import type { OperationDefinition } from "../core/operation";

const Input = z.strictObject({
  address_id: AddressId.optional(),
  from: z
    .string()
    .trim()
    .min(1)
    .max(320)
    .transform((text) => text.toLowerCase())
    .optional(),
  kind: z.enum(MAIL_KINDS).optional(),
  since: IsoTime.optional(),
  limit: Limit,
  cursor: Cursor.pipe(
    z.object({ at: z.number().int(), id: MailId }),
  ).optional(),
});
type Input = z.infer<typeof Input>;

function filterOf(input: Input) {
  return {
    address_id: input.address_id ?? null,
    from: input.from ?? null,
    kind: input.kind ?? null,
    since: input.since ?? null,
    before: input.cursor ?? null,
    limit: input.limit + 1,
  };
}

type Output = {
  mails: {
    mail_id: string;
    sender_verified: boolean;
    risk: string[];
    to: string;
    received_at: string;
    kind: string;
    has_attachments: boolean;
    mail_content: { from: string; subject: string };
  }[];
  next_cursor: string | null;
  /** Codes get_code could give, when verification mails are hidden. */
  codes_waiting?: WaitingCode[];
};

export const listMails: OperationDefinition<Input, Output> = {
  name: "list_mails",
  actors: ["agent"],
  input: Input,
  writes: false,
  tier: () => 1,
  // A named address must be within the agent's reach, so the reply does not
  // tell whether another agent's address exists.
  inScope: (ctx, input) =>
    input.address_id === undefined ||
    (ctx.actor.type === "agent" &&
      isAddressInView(ctx.db, ctx.actor.agent_id, input.address_id)),
  async prepare(_config, raw, db, actor) {
    if (!db?.mail || actor?.type !== "agent") return;
    const parsed = Input.safeParse(raw);
    if (!parsed.success) return;
    const filter = filterOf(parsed.data);
    if (
      filter.address_id &&
      !isAddressInView(db, actor.agent_id, filter.address_id)
    )
      return;
    const hideAuth = findAgent(db, actor.agent_id)?.auth_mails !== "shown";
    if (hideAuth && !filter.before && (!filter.kind || filter.kind === "auth"))
      await db.mail.codes(db, systemClock.now(), filter);
    await db.mail.page(db, { ...filter, hideAuth }, () =>
      listVisibleMails(db, actor.agent_id, filter),
    );
  },
  run(ctx, input) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    // Read one more than asked, to know whether there is a next page.
    const rows = listVisibleMails(ctx.db, ctx.actor.agent_id, filterOf(input));
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    const hasMore = rows.length > input.limit && last !== undefined;
    // Verification mails are hidden from an agent by default, so an agent
    // looking here for a code would think none came. Say so, and on the
    // first page name the codes get_code could give (within the filters).
    const hidesAuth =
      findAgent(ctx.db, ctx.actor.agent_id)?.auth_mails !== "shown";
    const codes =
      hidesAuth &&
      input.cursor === undefined &&
      (input.kind === undefined || input.kind === "auth")
        ? waitingCodes(ctx, {
            address_id: input.address_id ?? null,
            from: input.from ?? null,
            since: input.since ?? null,
          })
        : [];
    return {
      status: "ok",
      data: {
        mails: page.map((row) => ({
          mail_id: row.id,
          sender_verified: row.sender_verified,
          risk: row.risk,
          to: row.address,
          received_at: toIso(row.received_at),
          kind: row.kind,
          has_attachments: row.has_attachments,
          mail_content: { from: row.from_address, subject: row.subject },
        })),
        next_cursor: hasMore ? encodeCursor(last.received_at, last.id) : null,
        ...(codes.length > 0 ? { codes_waiting: codes } : {}),
      },
      message_id: !hidesAuth
        ? hasMore
          ? "A22"
          : "A23"
        : hasMore
          ? "A27"
          : codes.length > 0
            ? "A29"
            : "A26",
    };
  },
};
