// The general section of settings: the language, how long mail is kept, and
// the logins in use. Only the user runs these.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」
import { AuditLogId, newId } from "../../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import { errorNameOf, logEvent } from "../../shared/logger";
import { toIso } from "../../shared/time";
import { insertAuditLog } from "../../store/audit-logs";
import { setMailsDeleteAt } from "../../store/mails";
import { setOutgoingMailsDeleteAt } from "../../store/outgoing-mails";
import {
  deleteSession,
  listSessions as listSessionRows,
} from "../../store/sessions";
import { setUserLocale, setUserRetention } from "../../store/users";
import { deleteMailsPastRetention } from "../core/expiry";
import {
  isWaiting,
  type OperationContext,
  type OperationDefinition,
} from "../core/operation";

const DAY_MS = 24 * 60 * 60 * 1000;

function recordSetting(
  ctx: OperationContext,
  result: string,
  targetId: string | null = null,
): void {
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "user",
    agent_id: null,
    action: "setting_changed",
    operation: null,
    result,
    target_id: targetId,
  });
}

/** change_locale: the language of the screen and of notices. */
export const changeLocale: OperationDefinition<
  ParsedScreenInput<"change_locale">,
  never
> = {
  name: "change_locale",
  actors: ["user"],
  input: SCREEN_API.change_locale.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    setUserLocale(ctx.db, input.locale);
    recordSetting(ctx, "locale_changed");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

/**
 * change_retention: how long mail is kept, for every agent. Each mail's
 * deletion time moves with it, so a shorter period deletes mail past it at
 * once (C06), and a longer one keeps mail that was due.
 */
export const changeRetention: OperationDefinition<
  ParsedScreenInput<"change_retention">,
  never
> = {
  name: "change_retention",
  actors: ["agent", "user"],
  approvable: true,
  recall: true,
  input: SCREEN_API.change_retention.input,
  writes: true,
  // It changes the period for every agent, so an agent needs the user's approval.
  tier: () => 2,
  inScope: () => true,
  run(ctx, input) {
    const days = input.days === "forever" ? null : input.days;
    const keepMs = days === null ? null : days * DAY_MS;
    setUserRetention(ctx.db, days);
    setMailsDeleteAt(ctx.db, keepMs);
    setOutgoingMailsDeleteAt(ctx.db, keepMs);
    recordSetting(ctx, "retention_changed");
    return { status: "ok", message_id: "I05" };
  },
  async afterCommit(env, step) {
    // Only once the period has changed: a request still waiting for the user
    // to lengthen it must not delete mail the longer period would keep.
    if (isWaiting(step) || step.status !== "ok") return step;
    if (env.config.files === undefined) return step;
    // The period has changed either way. What is left over is deleted by the
    // daily job, so a failure here does not fail the change.
    try {
      await deleteMailsPastRetention({
        commit: (fn) => env.commit((ctx) => fn(ctx.db)),
        files: env.config.files,
        now: env.clock.now(),
      });
    } catch (error) {
      logEvent("retention_cleanup_failed", { error_name: errorNameOf(error) });
    }
    return step;
  },
  storedResult: (result) => result,
};

/** list_sessions: the logins in use, the most recently used first. */
export const listSessions: OperationDefinition<
  ParsedScreenInput<"list_sessions">,
  ScreenOutput<"list_sessions">
> = {
  name: "list_sessions",
  actors: ["user"],
  input: SCREEN_API.list_sessions.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  run(ctx) {
    const current = ctx.actor.type === "user" ? ctx.actor.session_id : null;
    return {
      status: "ok",
      data: {
        sessions: listSessionRows(ctx.db)
          .filter(
            (s) => ctx.limits.edition !== "hosted" || s.expires_at > ctx.now,
          )
          .map((row) => ({
            session_id: row.id,
            device_name: row.device_name,
            last_used_at: toIso(row.last_used_at),
            current: row.id === current,
          })),
      },
      message_id: "I05",
    };
  },
};

/** revoke_session: sign a login out. The screen goes to /login if it was its own. */
export const revokeSession: OperationDefinition<
  ParsedScreenInput<"revoke_session">,
  never
> = {
  name: "revoke_session",
  actors: ["user"],
  input: SCREEN_API.revoke_session.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    if (!deleteSession(ctx.db, input.session_id))
      return { status: "not_found", message_id: "A07" };
    recordSetting(ctx, "session_revoked", input.session_id);
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};
