import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationTargetId } from "../../../src/shared/ids";
import type { ScreenNotificationTarget } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import type { BrowserSubscribeOutcome } from "../lib/push";
import { AppProvider } from "../shell/AppContext";
import { NotificationsSection } from "./NotificationsSection";

afterEach(() => {
  cleanup();
});

const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: { p256dh: "BPub", auth: "secret" },
};

/** A screen API with targets in memory. */
function fakeApi(options: { key: string | null; testOk?: boolean }) {
  const calls: { operation: string; input: unknown }[] = [];
  const targets: ScreenNotificationTarget[] = [];
  const answer = (operation: string): unknown => {
    switch (operation) {
      case "get_home_summary":
        return {
          status: "ok",
          message_id: "A23",
          data: {
            pending_approval_count: 0,
            quarantined_count: 0,
            warnings: [],
            approvals: [],
            agents: [],
            locale: "en",
            retention_days: 90,
          },
        };
      case "list_notification_targets":
        return {
          status: "ok",
          message_id: "I05",
          data: { targets: [...targets], web_push_key: options.key },
        };
      case "add_notification_target": {
        const id = NotificationTargetId.parse(
          `ntf_${String(targets.length + 1).padStart(16, "0")}`,
        );
        targets.push({
          target_id: id,
          kind: "discord",
          label: "Added",
          created_at: "2026-12-06T00:00:00.000Z",
        });
        return { status: "ok", message_id: "I05", data: { target_id: id } };
      }
      case "test_notification":
        return options.testOk === false
          ? { status: "send_failed", message_id: "A15" }
          : { status: "ok", message_id: "I05" };
      case "remove_notification_target":
        targets.length = 0;
        return { status: "ok", message_id: "I05" };
      default:
        return { status: "ok", message_id: "I05" };
    }
  };
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push({ operation, input });
      const result = parseScreenResult(operation, answer(operation));
      return Promise.resolve(
        result === null
          ? { kind: "network_error", message_id: "E02" }
          : { kind: "result", result },
      );
    },
  };
  return { api, calls };
}

async function renderSection(
  api: ScreenApiClient,
  onSubscribe: (key: string) => Promise<BrowserSubscribeOutcome> = () =>
    Promise.resolve({ kind: "unsupported" }),
) {
  render(
    <AppProvider api={api} navigate={vi.fn()} pollIntervalMs={0}>
      <NotificationsSection onSubscribe={onSubscribe} userAgent={MAC_CHROME} />
    </AppProvider>,
  );
  await act(() => Promise.resolve());
}

function addCalls(calls: { operation: string; input: unknown }[]) {
  return calls
    .filter((c) => c.operation === "add_notification_target")
    .map((c) => c.input);
}

describe("NotificationsSection", () => {
  it("warns with W01 and cannot add a browser without the app's key", async () => {
    const { api } = fakeApi({ key: null });
    await renderSection(api);

    expect(
      screen.getByText(
        "Notices cannot reach you. You would miss approval requests.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("No notification targets yet")).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Add this browser",
      }).disabled,
    ).toBe(true);
    expect(
      screen.getByText(
        "Browser notices need the app's notification keys. See the setup guide.",
      ),
    ).toBeTruthy();
  });

  it("subscribes this browser with the key and adds it with the device name", async () => {
    const { api, calls } = fakeApi({ key: "BKey" });
    const onSubscribe = vi.fn((key: string) => {
      expect(key).toBe("BKey");
      return Promise.resolve<BrowserSubscribeOutcome>({
        kind: "subscribed",
        subscription: SUBSCRIPTION,
      });
    });
    await renderSection(api, onSubscribe);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(addCalls(calls)).toEqual([
      { kind: "web_push", label: "Chrome · Mac", subscription: SUBSCRIPTION },
    ]);
    expect(screen.getByText("Added")).toBeTruthy();
  });

  it("tells iPhone users to add the page to the Home Screen", async () => {
    const { api, calls } = fakeApi({ key: "BKey" });
    await renderSection(api, () =>
      Promise.resolve({ kind: "needs_home_screen" }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText(/add this page to the Home Screen/)).toBeTruthy();
    expect(addCalls(calls)).toEqual([]);
  });

  it("checks a Discord URL before sending it", async () => {
    const { api, calls } = fakeApi({ key: null });
    await renderSection(api);

    fireEvent.click(screen.getByRole("button", { name: "Add Discord" }));
    fireEvent.change(screen.getByLabelText("Webhook URL"), {
      target: { value: "https://example.com/api/webhooks/1/abc" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText("This is not a Discord webhook URL")).toBeTruthy();
    expect(addCalls(calls)).toEqual([]);

    fireEvent.change(screen.getByLabelText("Webhook URL"), {
      target: { value: "https://discord.com/api/webhooks/1/abc" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(addCalls(calls)).toEqual([
      {
        kind: "discord",
        label: "Discord",
        webhook_url: "https://discord.com/api/webhooks/1/abc",
      },
    ]);
    expect(screen.queryByLabelText("Webhook URL")).toBeNull();
  });

  it("sends Telegram's token and chat", async () => {
    const { api, calls } = fakeApi({ key: null });
    await renderSection(api);

    fireEvent.click(screen.getByRole("button", { name: "Add Telegram" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Phone" },
    });
    fireEvent.change(screen.getByLabelText("Bot token"), {
      target: { value: "123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    });
    fireEvent.change(screen.getByLabelText("Chat ID"), {
      target: { value: "987654" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(addCalls(calls)).toEqual([
      {
        kind: "telegram",
        label: "Phone",
        bot_token: "123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        chat_id: "987654",
      },
    ]);
  });

  it("tries and removes a target", async () => {
    const { api, calls } = fakeApi({ key: null, testOk: false });
    await renderSection(api);
    fireEvent.click(screen.getByRole("button", { name: "Add Discord" }));
    fireEvent.change(screen.getByLabelText("Webhook URL"), {
      target: { value: "https://discord.com/api/webhooks/1/abc" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      screen.getByText("It did not arrive. Check the target's settings"),
    ).toBeTruthy();

    // Discord needs its webhook again to come back, so removal is confirmed (C14).
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const confirm = screen.getByRole("dialog", { name: /^Remove / });
    expect(
      calls.filter((c) => c.operation === "remove_notification_target"),
    ).toHaveLength(0);
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      calls.filter((c) => c.operation === "remove_notification_target"),
    ).toHaveLength(1);
    expect(screen.getByText("No notification targets yet")).toBeTruthy();
  });
});
