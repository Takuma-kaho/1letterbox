// Sending notices to the user's notification targets: browsers (Web Push),
// Discord and Telegram. The text is made here, in the user's language, from
// IDs only. A code, a body, or a subject is never in a notice, and Discord
// and Telegram, which can read what they carry, never get the service name.
// See docs/04_design/01_external/06_data_exchange.md「4. 通知」,
// docs/04_design/01_external/09_message_list.md「2. 通知（N）」, and
// docs/04_design/02_internal/02_external_interface.md「7. ブラウザの通知（Web Push）」「8. Discord、Telegram」
import { z } from "zod";
import { sendPush, type VapidKeys } from "../../external/web-push";
import type { Clock } from "../../shared/clock";
import {
  decryptSecret,
  encryptSecret,
  importSecretKey,
} from "../../shared/crypto";
import { OutgoingMailId, type NotificationTargetId } from "../../shared/ids";
import {
  codeText,
  formatMessage,
  pickLocale,
  screenText,
  type Locale,
} from "../../shared/i18n";
import {
  DiscordWebhookUrl,
  PushSubscription,
  TelegramBotToken,
  TelegramChatId,
} from "../../shared/inputs";
import { errorNameOf, logEvent } from "../../shared/logger";
import type { Notice, Notifier } from "../../shared/notice";
import { browserActive } from "../../store/browser-notices";
import { findAddress } from "../../store/addresses";
import { findAgent } from "../../store/agents";
import { findApproval } from "../../store/approval-requests";
import type { Db } from "../../store/db";
import {
  deleteNotificationTarget,
  findNotificationTarget,
  listNotificationTargets,
  type NotificationTargetRow,
} from "../../store/notification-targets";
import { findOutgoingMail } from "../../store/outgoing-mails";
import { getUser } from "../../store/users";
import { approvalItemOf } from "../approvals/list-approvals";

/** Where the secret of a target is stored, for encryptSecret. */
export const TARGET_SECRET_CONTEXT = "notification_targets.secret";

/**
 * What a target's secret holds, encrypted. `origin` is where the screen is
 * served from, for links in notices.
 */
export const TargetSecret = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("web_push"),
    subscription: PushSubscription,
    origin: z.string(),
  }),
  z.strictObject({
    kind: z.literal("discord"),
    webhook_url: DiscordWebhookUrl,
    origin: z.string(),
  }),
  z.strictObject({
    kind: z.literal("telegram"),
    bot_token: TelegramBotToken,
    chat_id: TelegramChatId,
    origin: z.string(),
  }),
]);
export type TargetSecret = z.infer<typeof TargetSecret>;

export async function sealTargetSecret(
  encryptionKey: string,
  secret: TargetSecret,
): Promise<ArrayBuffer> {
  const sealed = await encryptSecret(
    await importSecretKey(encryptionKey),
    JSON.stringify(secret),
    TARGET_SECRET_CONTEXT,
  );
  return new Uint8Array(sealed).buffer;
}

async function openTargetSecret(
  encryptionKey: string,
  row: NotificationTargetRow,
): Promise<TargetSecret> {
  const text = await decryptSecret(
    await importSecretKey(encryptionKey),
    new Uint8Array(row.secret),
    TARGET_SECRET_CONTEXT,
  );
  return TargetSecret.parse(JSON.parse(text));
}

/** A notice as text: the title, the body, the body without the service, and the path to open. */
export type NoticeMessage = {
  title: string;
  body: string;
  /** For targets that can read what they carry (Discord, Telegram). */
  private_body: string;
  path: string;
};

/**
 * The text of a notice in the user's language, or null when there is
 * nothing to tell any more (the request was already decided).
 */
export function noticeMessage(
  db: Db,
  locale: Locale,
  notice: Notice,
): NoticeMessage | null {
  const message = (
    id: string,
    params: Record<string, string | number>,
    path: string,
  ): NoticeMessage => {
    const body = formatMessage(locale, id, params);
    return {
      title: formatMessage(locale, id, params, "title"),
      body,
      private_body:
        "service" in params
          ? formatMessage(locale, id, params, "private_body")
          : body,
      path,
    };
  };
  switch (notice.kind) {
    case "approval_request": {
      const approval = findApproval(db, notice.approval_id);
      if (approval === null || approval.status !== "pending") return null;
      const agent = findAgent(db, approval.agent_id)?.name ?? "";
      const path = `/approvals/${approval.id}`;
      if (approval.kind === "code")
        return message(
          "N01",
          { agent, service: approvalItemOf(db, approval).service ?? "" },
          path,
        );
      if (approval.kind === "operation") return message("N04", { agent }, path);
      if (approval.kind === "attachment")
        return message("N02", { agent }, path);
      const outgoingId = OutgoingMailId.safeParse(approval.target_id);
      const outgoing = outgoingId.success
        ? findOutgoingMail(db, outgoingId.data)
        : null;
      const personal =
        outgoing !== null &&
        findAddress(db, outgoing.from_address_id)?.kind === "personal";
      return message(personal ? "N09" : "N03", { agent }, path);
    }
    case "agent_suspended":
      return message(
        "N06",
        {
          agent: findAgent(db, notice.agent_id)?.name ?? "",
          reason: codeText(locale, `suspended_reason.${notice.reason}`),
        },
        `/agents/${notice.agent_id}`,
      );
    case "quarantine":
      return message(
        "N08",
        {
          agent: findAgent(db, notice.agent_id)?.name ?? "",
          count: notice.count,
        },
        "/quarantine",
      );
    case "send_disconnected":
      return message("N10", {}, "/settings?tab=connections");
    case "update_failed":
      return message(
        "N11",
        { version: notice.version },
        "/settings?tab=general",
      );
  }
}

function testMessage(locale: Locale): NoticeMessage {
  const body = screenText(locale, "notice.test.body");
  return {
    title: screenText(locale, "notice.test.title"),
    body,
    private_body: body,
    path: "/settings?tab=notifications",
  };
}

/**
 * Text for Discord, where names could hold markdown or mentions: markdown
 * characters are escaped, and mentions are turned off in the request.
 */
function escapeDiscord(text: string): string {
  return text.replace(/[\\*_~`|>[\]()#@<]/g, (ch) => `\\${ch}`);
}

export type NotifierDeps = {
  hosted?: boolean;
  db: Db;
  clock: Clock;
  encryption_key: string;
  /** Null when the app has no VAPID keys: browser notices cannot be sent. */
  vapid: VapidKeys | null;
  fetch: typeof fetch;
};

type SendOutcome = "sent" | "gone" | "failed";

async function sendToTarget(
  deps: NotifierDeps,
  row: NotificationTargetRow,
  message: NoticeMessage,
): Promise<SendOutcome> {
  const secret = await openTargetSecret(deps.encryption_key, row);
  // Push encryption may finish after logout. Check again at the actual send.
  const deliver: typeof fetch = (url, init) => {
    if (deps.hosted) {
      if (
        !findNotificationTarget(deps.db, row.id) ||
        (secret.kind === "web_push" &&
          !browserActive(deps.db, row.id, deps.clock.now()))
      )
        return Promise.resolve(new Response(null, { status: 403 }));
    }
    return deps.fetch(url, init);
  };
  const link = `${secret.origin}${message.path}`;
  switch (secret.kind) {
    case "web_push":
      if (deps.vapid === null) return "failed";
      // The browser shows it; the service worker opens the path on a tap.
      return sendPush(
        deliver,
        deps.vapid,
        secret.subscription,
        { title: message.title, body: message.body, path: message.path },
        secret.origin,
        deps.clock.now(),
      );
    case "discord": {
      const response = await deliver(secret.webhook_url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: `**${escapeDiscord(message.title)}**\n${escapeDiscord(message.private_body)}\n${link}`,
          allowed_mentions: { parse: [] },
        }),
      });
      return response.ok ? "sent" : "failed";
    }
    case "telegram": {
      const response = await deliver(
        `https://api.telegram.org/bot${secret.bot_token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Plain text: no formatting is read from names.
          body: JSON.stringify({
            chat_id: secret.chat_id,
            text: `${message.title}\n${message.private_body}\n${link}`,
            link_preview_options: { is_disabled: true },
          }),
        },
      );
      return response.ok ? "sent" : "failed";
    }
  }
}

/** Send to one target. Never throws: a failure is logged with its kind only. */
async function trySend(
  deps: NotifierDeps,
  row: NotificationTargetRow,
  message: NoticeMessage,
): Promise<SendOutcome> {
  try {
    const outcome = await sendToTarget(deps, row, message);
    if (outcome === "gone") {
      // The browser no longer takes notices there.
      deps.db.transaction(() => deleteNotificationTarget(deps.db, row.id));
    }
    if (outcome !== "sent")
      logEvent("notice_failed", { target_kind: row.kind });
    return outcome;
  } catch (error) {
    logEvent("notice_failed", {
      target_kind: row.kind,
      error_name: errorNameOf(error),
    });
    return "failed";
  }
}

export function createNotifier(deps: NotifierDeps): Notifier {
  const localeOf = (): Locale => pickLocale(getUser(deps.db)?.locale ?? null);
  return {
    async send(notices) {
      const locale = localeOf();
      const targets = listNotificationTargets(deps.db).filter(
        (row) =>
          !deps.hosted ||
          row.kind !== "web_push" ||
          browserActive(deps.db, row.id, deps.clock.now()),
      );
      if (targets.length === 0) return;
      const messages = notices
        .map((notice) => noticeMessage(deps.db, locale, notice))
        .filter((m) => m !== null);
      await Promise.all(
        messages.flatMap((message) =>
          targets.map((row) => trySend(deps, row, message)),
        ),
      );
    },
    async test(targetId: NotificationTargetId) {
      const row = findNotificationTarget(deps.db, targetId);
      if (row === null) return false;
      return (await trySend(deps, row, testMessage(localeOf()))) === "sent";
    },
  };
}
