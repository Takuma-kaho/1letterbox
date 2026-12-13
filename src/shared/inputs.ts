// Input schemas shared across MCP tools, screen API contracts, and ops.
// See docs/04_design/02_internal/02_external_interface.md「3-2. ツールの共通の決まり」
import { z } from "zod";

/** The key an agent sets on each write call, so a repeated call runs once. */
export const RequestKey = z.string().min(8).max(100);

/** A GitHub `owner/repo` name, as GitHub allows it. */
export const REPO_PATTERN = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

/** Where a browser takes notices, and the keys to encrypt them for it (Web Push). */
export const PushSubscription = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  keys: z.strictObject({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});
export type PushSubscription = z.infer<typeof PushSubscription>;

/** A Discord webhook: only Discord's own hosts and path. */
export const DiscordWebhookUrl = z
  .url({ protocol: /^https$/ })
  .max(500)
  .refine((value) => {
    const url = new URL(value);
    return (
      ["discord.com", "discordapp.com"].includes(url.hostname) &&
      url.pathname.startsWith("/api/webhooks/")
    );
  });

/** A Telegram bot token, as BotFather gives it. */
export const TelegramBotToken = z
  .string()
  .regex(/^\d{1,20}:[A-Za-z0-9_-]{20,100}$/);

/** A Telegram chat: its number, or @name for a channel. */
export const TelegramChatId = z
  .string()
  .regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/);
