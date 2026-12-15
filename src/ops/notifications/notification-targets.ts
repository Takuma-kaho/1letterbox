// The notifications tab of settings: where notices go. Only the user runs
// these. A target's secret is encrypted before it is stored and never given
// back to the screen.
// See docs/04_design/02_internal/04_screen_detail.md「3-10. S08 通知の設定（S07 設定の「通知」タブ）」
import { attachBrowser, supportedPush } from "../../store/browser-notices";
import { MAX_NOTIFICATION_TARGETS } from "../../shared/config";
import { AuditLogId, NotificationTargetId, newId } from "../../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import { insertAuditLog } from "../../store/audit-logs";
import {
  countNotificationTargets,
  deleteNotificationTarget,
  findNotificationTarget,
  insertNotificationTarget,
  listNotificationTargets,
} from "../../store/notification-targets";
import { sealTargetSecret, type TargetSecret } from "./notify";
import {
  isWaiting,
  type OperationContext,
  type OperationDefinition,
} from "../core/operation";

function recordTarget(
  ctx: OperationContext,
  result: string,
  targetId: NotificationTargetId,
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

/** list_notification_targets: the targets, and the key a browser needs to subscribe. */
export const listNotificationTargetsOp: OperationDefinition<
  ParsedScreenInput<"list_notification_targets">,
  ScreenOutput<"list_notification_targets">
> = {
  name: "list_notification_targets",
  actors: ["user"],
  input: SCREEN_API.list_notification_targets.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  run(ctx) {
    return {
      status: "ok",
      data: {
        targets: listNotificationTargets(ctx.db).map((row) => ({
          target_id: row.id,
          kind: row.kind,
          label: row.label,
          created_at: toIso(row.created_at),
        })),
        web_push_key: null,
      },
      message_id: "I05",
    };
  },
  async finish(config, result) {
    // The key is the app's setting, not a row, so it is added here.
    if (result.status !== "ok" || result.data === undefined) return result;
    return Promise.resolve({
      ...result,
      data: { ...result.data, web_push_key: config.web_push_key ?? null },
    });
  },
};

type AddInput = ParsedScreenInput<"add_notification_target">;
type AddCarrier = { id: NotificationTargetId; input: AddInput } | null;

/**
 * add_notification_target: the secret is encrypted after the first step,
 * with the origin the screen is served from, so notices can link back.
 */
export const addNotificationTarget: OperationDefinition<
  AddInput,
  ScreenOutput<"add_notification_target">,
  AddCarrier
> = {
  name: "add_notification_target",
  actors: ["user"],
  input: SCREEN_API.add_notification_target.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  prepare(_config, rawInput) {
    const parsed = SCREEN_API.add_notification_target.input.safeParse(rawInput);
    return Promise.resolve(
      parsed.success
        ? { id: newId(NotificationTargetId), input: parsed.data }
        : null,
    );
  },
  run(ctx, input, prepared) {
    if (prepared === null)
      return {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "kind" },
      };
    if (
      ctx.limits.edition === "hosted" &&
      input.kind === "web_push" &&
      !supportedPush(input.subscription.endpoint)
    )
      return { status: "not_available", message_id: "A18" };
    if (countNotificationTargets(ctx.db) >= MAX_NOTIFICATION_TARGETS)
      return {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "target_count" },
      };
    return {
      status: "ok",
      data: { target_id: prepared.id },
      message_id: "I05",
    };
  },
  async afterCommit(env, step, prepared) {
    if (isWaiting(step) || step.status !== "ok" || prepared === null)
      return step;
    if (
      prepared.input.kind === "web_push" &&
      env.config.web_push_key === undefined
    )
      return { status: "not_available", message_id: "A18" };
    const origin = env.commit((ctx) =>
      ctx.actor.type === "user" ? (ctx.actor.origin ?? "") : "",
    );
    const { input } = prepared;
    const secret: TargetSecret =
      input.kind === "web_push"
        ? { kind: "web_push", subscription: input.subscription, origin }
        : input.kind === "discord"
          ? { kind: "discord", webhook_url: input.webhook_url, origin }
          : {
              kind: "telegram",
              bot_token: input.bot_token,
              chat_id: input.chat_id,
              origin,
            };
    const sealed = await sealTargetSecret(env.config.encryption_key, secret);
    env.commit((ctx) => {
      insertNotificationTarget(ctx.db, {
        id: prepared.id,
        kind: input.kind,
        label: input.label,
        secret: sealed,
        created_at: ctx.now,
      });
      if (
        ctx.limits.edition === "hosted" &&
        ctx.actor.type === "user" &&
        input.kind === "web_push"
      )
        attachBrowser(ctx.db, ctx.actor.session_id, prepared.id, ctx.now);
      recordTarget(ctx, "notification_target_added", prepared.id);
    });
    return step;
  },
  storedResult: (result) => ({
    status: result.status,
    message_id: result.message_id,
  }),
};

/** remove_notification_target. */
export const removeNotificationTarget: OperationDefinition<
  ParsedScreenInput<"remove_notification_target">,
  never
> = {
  name: "remove_notification_target",
  actors: ["user"],
  input: SCREEN_API.remove_notification_target.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    if (!deleteNotificationTarget(ctx.db, input.target_id))
      return { status: "not_found", message_id: "A07" };
    recordTarget(ctx, "notification_target_removed", input.target_id);
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

/** test_notification: one test notice to one target. */
export const testNotification: OperationDefinition<
  ParsedScreenInput<"test_notification">,
  never,
  ParsedScreenInput<"test_notification"> | null
> = {
  name: "test_notification",
  actors: ["user"],
  input: SCREEN_API.test_notification.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  prepare(_config, rawInput) {
    const parsed = SCREEN_API.test_notification.input.safeParse(rawInput);
    return Promise.resolve(parsed.success ? parsed.data : null);
  },
  run(ctx, input) {
    if (findNotificationTarget(ctx.db, input.target_id) === null)
      return { status: "not_found", message_id: "A07" };
    return { status: "ok", message_id: "I05" };
  },
  async afterCommit(env, step, prepared) {
    if (isWaiting(step) || step.status !== "ok" || prepared === null)
      return step;
    const sent = (await env.config.notifier?.test(prepared.target_id)) ?? false;
    return sent ? step : { status: "send_failed", message_id: "A15" };
  },
};
