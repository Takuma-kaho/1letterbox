// The notifications tab: adding, listing, removing and testing targets.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { approvalHarness } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { fakeNotifier } from "../../../test/helpers/notifier";
import { userRow } from "../../../test/helpers/rows";
import { MAX_NOTIFICATION_TARGETS } from "../../shared/config";
import { NotificationTargetId, newId } from "../../shared/ids";
import { SCREEN_API } from "../../shared/screen-api";
import type { Db } from "../../store/db";
import { listNotificationTargets } from "../../store/notification-targets";
import { insertUser } from "../../store/users";
import {
  addNotificationTarget,
  listNotificationTargetsOp,
  removeNotificationTarget,
  testNotification,
} from "./notification-targets";
import { getHomeSummary } from "../settings/home-summary";
import type { OperationOutcome } from "../core/run-operation";

const OPS = [
  listNotificationTargetsOp,
  addNotificationTarget,
  removeNotificationTarget,
  testNotification,
  getHomeSummary,
];
const WEBHOOK = "https://discord.com/api/webhooks/123/secret-part";
const BOT_TOKEN = "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_abc";
const SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  },
};

async function setup(
  db: Db,
  options: { webPushKey?: string; testAnswer?: boolean } = {},
) {
  insertUser(db, userRow());
  const fake = fakeNotifier(options.testAnswer);
  const t = await approvalHarness(db, OPS, undefined, undefined, {
    notifier: fake.notifier,
    ...(options.webPushKey === undefined
      ? {}
      : { web_push_key: options.webPushKey }),
  });
  return { ...t, ...fake };
}

function resultOf(outcome: OperationOutcome) {
  if (outcome.kind !== "result") throw new Error("Expected a result.");
  return outcome.result;
}

function targetIdOf(outcome: OperationOutcome) {
  return SCREEN_API.add_notification_target.output.parse(resultOf(outcome).data)
    .target_id;
}

describe("add_notification_target and list_notification_targets", () => {
  it("adds each kind with its secret encrypted, and lists them without the secret", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, { webPushKey: "BPublicKey" });
      await t.userCall("add_notification_target", {
        kind: "web_push",
        label: "Chrome · Mac",
        subscription: SUBSCRIPTION,
      });
      await t.userCall("add_notification_target", {
        kind: "discord",
        label: "Discord",
        webhook_url: WEBHOOK,
      });
      await t.userCall("add_notification_target", {
        kind: "telegram",
        label: "Telegram",
        bot_token: BOT_TOKEN,
        chat_id: "-1001234",
      });
      const listed = resultOf(
        await t.userCall("list_notification_targets", {}),
      );
      const raw = listNotificationTargets(db).map((row) =>
        new TextDecoder().decode(row.secret),
      );
      return { listed, raw };
    });
    const data = SCREEN_API.list_notification_targets.output.parse(
      outcome.listed.data,
    );
    expect(data.web_push_key).toBe("BPublicKey");
    expect(data.targets.map((t) => [t.kind, t.label])).toEqual([
      ["web_push", "Chrome · Mac"],
      ["discord", "Discord"],
      ["telegram", "Telegram"],
    ]);
    const shown = JSON.stringify(outcome.listed);
    expect(shown).not.toContain("secret-part");
    expect(shown).not.toContain(BOT_TOKEN);
    for (const stored of outcome.raw) {
      expect(stored).not.toContain("secret-part");
      expect(stored).not.toContain(BOT_TOKEN);
      expect(stored).not.toContain("fcm.googleapis.com");
    }
  });

  it("refuses a webhook that is not Discord's, and a bad Telegram token", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return [
        await t.userCall("add_notification_target", {
          kind: "discord",
          label: "Not Discord",
          webhook_url: "https://evil.example/api/webhooks/1/2",
        }),
        await t.userCall("add_notification_target", {
          kind: "telegram",
          label: "Telegram",
          bot_token: "not-a-token",
          chat_id: "1",
        }),
      ].map((o) => resultOf(o).status);
    });
    expect(outcome).toEqual(["invalid_input", "invalid_input"]);
  });

  it("cannot add a browser when the app has no keys for browser notices", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const added = await t.userCall("add_notification_target", {
        kind: "web_push",
        label: "Chrome · Mac",
        subscription: SUBSCRIPTION,
      });
      const listed = resultOf(
        await t.userCall("list_notification_targets", {}),
      );
      return {
        added: resultOf(added).status,
        listed,
        count: listNotificationTargets(db).length,
      };
    });
    expect(outcome.added).toBe("not_available");
    expect(outcome.count).toBe(0);
    expect(
      SCREEN_API.list_notification_targets.output.parse(outcome.listed.data)
        .web_push_key,
    ).toBeNull();
  });

  it(`keeps at most ${MAX_NOTIFICATION_TARGETS} targets`, async () => {
    const statuses = await withDb(async (db) => {
      const t = await setup(db);
      const out: string[] = [];
      for (let i = 0; i <= MAX_NOTIFICATION_TARGETS; i++) {
        out.push(
          resultOf(
            await t.userCall("add_notification_target", {
              kind: "discord",
              label: `Discord ${i}`,
              webhook_url: WEBHOOK,
            }),
          ).status,
        );
      }
      return out;
    });
    expect(statuses.at(-1)).toBe("invalid_input");
    expect(statuses.filter((s) => s === "ok")).toHaveLength(
      MAX_NOTIFICATION_TARGETS,
    );
  });

  it("records adding and removing in the history", async () => {
    const logs = await withDb(async (db) => {
      const t = await setup(db);
      const id = targetIdOf(
        await t.userCall("add_notification_target", {
          kind: "discord",
          label: "Discord",
          webhook_url: WEBHOOK,
        }),
      );
      const removed = await t.userCall("remove_notification_target", {
        target_id: id,
      });
      const again = await t.userCall("remove_notification_target", {
        target_id: id,
      });
      return {
        removed: resultOf(removed).status,
        again: resultOf(again).status,
        logs: db.all(
          z.object({ result: z.string() }),
          "SELECT result FROM audit_logs ORDER BY at, rowid",
        ),
      };
    });
    expect(logs.removed).toBe("ok");
    expect(logs.again).toBe("not_found");
    expect(logs.logs.map((l) => l.result)).toEqual([
      "notification_target_added",
      "notification_target_removed",
    ]);
  });
});

describe("W01 on Home", () => {
  it("warns until a target is added, and again when the last one is removed", async () => {
    await withDb(async (db) => {
      const t = await setup(db);
      const warnings = async () =>
        SCREEN_API.get_home_summary.output
          .parse(resultOf(await t.userCall("get_home_summary", {})).data)
          .warnings.map((w) => w.id);
      expect(await warnings()).toContain("W01");
      const id = targetIdOf(
        await t.userCall("add_notification_target", {
          kind: "discord",
          label: "Discord",
          webhook_url: WEBHOOK,
        }),
      );
      expect(await warnings()).not.toContain("W01");
      await t.userCall("remove_notification_target", { target_id: id });
      expect(await warnings()).toContain("W01");
    });
  });
});

describe("test_notification", () => {
  it("sends a test and says when the target did not take it", async () => {
    const outcome = await withDb(async (db) => {
      const ok = await setup(db);
      const id = targetIdOf(
        await ok.userCall("add_notification_target", {
          kind: "discord",
          label: "Discord",
          webhook_url: WEBHOOK,
        }),
      );
      return {
        sent: resultOf(
          await ok.userCall("test_notification", { target_id: id }),
        ),
        tested: ok.tested,
        id,
        missing: resultOf(
          await ok.userCall("test_notification", {
            target_id: newId(NotificationTargetId),
          }),
        ),
      };
    });
    expect(outcome.sent.status).toBe("ok");
    expect(outcome.tested).toEqual([outcome.id]);
    expect(outcome.missing.status).toBe("not_found");
  });

  it("answers send_failed when the target refuses", async () => {
    const status = await withDb(async (db) => {
      const t = await setup(db, { testAnswer: false });
      const id = targetIdOf(
        await t.userCall("add_notification_target", {
          kind: "discord",
          label: "Discord",
          webhook_url: WEBHOOK,
        }),
      );
      return resultOf(await t.userCall("test_notification", { target_id: id }))
        .status;
    });
    expect(status).toBe("send_failed");
  });

  it("is not a tool an agent can call", async () => {
    const status = await withDb(async (db) => {
      const t = await setup(db);
      return resultOf(await t.agentCall("list_notification_targets", {}))
        .status;
    });
    expect(status).toBe("not_available");
  });
});
