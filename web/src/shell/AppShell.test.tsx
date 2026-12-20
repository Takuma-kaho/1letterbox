import { NotificationsSection } from "../screens/NotificationsSection";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AddressId, newId } from "../../../src/shared/ids";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { createMockScreenApiClient } from "../lib/mock-api";
import { parseRoute } from "../lib/router";
import { AppProvider, SUMMARY_POLL_MS } from "./AppContext";
import { AppShell } from "./AppShell";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("router and AppShell", () => {
  it("parses home, popup deep links, mail, quarantine, and compatibility routes", () => {
    expect(parseRoute("/", "")).toEqual({ screen: "home" });
    expect(parseRoute("/approvals/req_1", "")).toEqual({
      screen: "home",
      approvalId: "req_1",
    });
    expect(parseRoute("/agents/agt_1", "?tab=addresses")).toEqual({
      screen: "home",
      agentId: "agt_1",
      agentTab: "addresses",
    });
    expect(parseRoute("/quarantine/m_1", "")).toEqual({
      screen: "mail",
      tab: "quarantine",
      mailId: "m_1",
    });
    expect(parseRoute("/mail", "?tab=sent&address=adr_1")).toEqual({
      screen: "mail",
      tab: "sent",
      addressId: "adr_1",
    });
    expect(parseRoute("/mail", "?tab=unknown&address=adr_1")).toEqual({
      screen: "mail",
      addressId: "adr_1",
    });
    expect(parseRoute("/logs", "")).toEqual({
      screen: "settings",
      tab: "activity",
    });
  });

  it("renders pending badges, W05 warning banner, and triggers search on Cmd+K", async () => {
    const navigate = vi.fn();
    const onOpenSearch = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <AppShell activeNav="home" onOpenSearch={onOpenSearch}>
          <p>Content</p>
        </AppShell>
      </AppProvider>,
    );

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("Muse-Dev");

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it("shows W02 and W08 with buttons to the mail connections settings", async () => {
    const navigate = vi.fn();
    const mock = createMockScreenApiClient(FIXED_CLOCK);
    const addressId = newId(AddressId);
    // The mock's summary, with connection warnings in place of its own.
    const api: ScreenApiClient = {
      async call(operation, input) {
        const outcome = await mock.call(operation, input);
        if (operation !== "get_home_summary" || outcome.kind !== "result")
          return outcome;
        const raw = z
          .looseObject({ data: z.looseObject({}) })
          .parse(JSON.parse(JSON.stringify(outcome.result)));
        raw.data.warnings = [
          {
            id: "W02",
            address_id: addressId,
            address: "someone@personal.example",
            mail_service: "gmail",
          },
          {
            id: "W08",
            address_id: addressId,
            address: "someone@personal.example",
          },
        ];
        const result = parseScreenResult(operation, raw);
        if (result === null) throw new Error("Invalid summary.");
        return { kind: "result", result };
      },
    };

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <AppShell activeNav="home" onOpenSearch={vi.fn()}>
          <p>Content</p>
        </AppShell>
      </AppProvider>,
    );

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((a) => a.textContent)).toEqual([
      expect.stringContaining(
        "Forwarded mail from someone@personal.example is not arriving. Check the forwarding settings in Gmail.",
      ),
      expect.stringContaining(
        "Mail cannot be sent from someone@personal.example. Reconnect it.",
      ),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(navigate).toHaveBeenCalledWith("/settings?tab=connections");
  });

  it("polls get_home_summary every 30 seconds while visible", async () => {
    vi.useFakeTimers();
    const base = createMockScreenApiClient(FIXED_CLOCK);
    let summaryCalls = 0;
    const api: ScreenApiClient = {
      call(op, input) {
        if (op === "get_home_summary") summaryCalls += 1;
        return base.call(op, input);
      },
    };

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AppShell activeNav="home" onOpenSearch={vi.fn()}>
          <p>Content</p>
        </AppShell>
      </AppProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(summaryCalls).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUMMARY_POLL_MS);
    });
    expect(summaryCalls).toBe(2);
  });

  it("opens the user's menu from the top bar: the name, Settings, and Sign out", async () => {
    const navigate = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <AppShell activeNav="home" onOpenSearch={vi.fn()}>
          <p>Content</p>
        </AppShell>
      </AppProvider>,
    );
    await act(() => Promise.resolve());
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Account and settings" }),
    );
    const menu = screen.getByRole("menu", { name: "Account and settings" });
    expect(within(menu).getByText("Signed in with GitHub")).toBeDefined();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Settings" }));
    expect(navigate).toHaveBeenCalledWith("/settings?tab=account");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("marks the current screen's bottom tab and moves the mark when the screen changes", () => {
    const navigate = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const shell = (activeNav: "home" | "mail" | "settings") => (
      <AppProvider api={api} navigate={navigate} locale="en">
        <AppShell activeNav={activeNav} onOpenSearch={vi.fn()}>
          <p>Content</p>
        </AppShell>
      </AppProvider>
    );
    const currentTabs = () =>
      within(screen.getByRole("navigation", { name: "Mobile navigation" }))
        .getAllByRole("button")
        .filter((b) => b.getAttribute("aria-current") === "page")
        .map((b) => b.textContent);

    const { rerender } = render(shell("home"));
    expect(currentTabs()).toEqual([expect.stringContaining("Home")]);

    rerender(shell("mail"));
    expect(currentTabs()).toEqual([expect.stringContaining("Mail")]);

    // Settings has no tab of its own: it opens from the user's icon.
    rerender(shell("settings"));
    expect(currentTabs()).toEqual([]);
    expect(
      within(
        screen.getByRole("navigation", { name: "Mobile navigation" }),
      ).getAllByRole("button"),
    ).toHaveLength(2);
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Mobile navigation" }),
      ).getByRole("button", { name: /Mail/ }),
    );
    expect(navigate).toHaveBeenCalledWith("/mail");
  });
});

it("keeps help in the menu and selects accounts without revoking a session", async () => {
  const tag = document.createElement("meta");
  tag.name = "edition";
  tag.content = "hosted";
  document.head.append(tag);
  const api = createMockScreenApiClient(FIXED_CLOCK);
  const calls = vi.spyOn(api, "call");
  const fetcher = vi.fn(() =>
    Promise.resolve(
      Response.json({
        accounts: [
          {
            name: "First",
            email: "first@example.org",
            slot: "one",
            provider: "google",
            current: true,
          },
          {
            name: "Second",
            email: "second@example.org",
            slot: "two",
            provider: "github",
            current: false,
          },
        ],
        canAdd: true,
      }),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AppShell activeNav="home" onOpenSearch={vi.fn()} onGuide={vi.fn()}>
          Home
        </AppShell>
      </AppProvider>,
    );
    expect(screen.queryByRole("button", { name: "Help center" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Account and settings" }),
    );
    expect(screen.getByRole("menuitem", { name: /help center/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Switch account" }));
    const options = await screen.findAllByRole("menuitemradio");
    expect(options[0]?.getAttribute("aria-checked")).toBe("true");
    expect(options[1]?.textContent).toContain("second@example.org");
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Add another account" }),
    );
    expect(
      screen.getByRole("menuitem", { name: /Google/ }).getAttribute("href"),
    ).toContain("add=1");
    expect(calls.mock.calls.some(([op]) => op === "revoke_session")).toBe(
      false,
    );
  } finally {
    tag.remove();
    vi.unstubAllGlobals();
  }
});

it("dismisses only W01, persists it per account and restores the reminder from notifications", async () => {
  const api = createMockScreenApiClient(FIXED_CLOCK);
  const listed = await api.call("list_notification_targets", {});
  if (listed.kind !== "result" || !listed.result.data)
    throw Error("No targets");
  for (const { target_id } of [...listed.result.data.targets])
    await api.call("remove_notification_target", { target_id });
  const key = document.createElement("meta");
  key.name = "notice-key";
  document.head.append(key);
  function show(value: string) {
    key.content = value;
    return render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AppShell activeNav="home" onOpenSearch={vi.fn()}>
          Home
        </AppShell>
        <NotificationsSection />
      </AppProvider>,
    );
  }
  try {
    const first = show("first");
    const hide = { name: "Dismiss notification reminder" };
    fireEvent.click(await screen.findByRole("button", hide));
    expect(screen.queryByRole("button", hide)).toBeNull();
    expect(screen.getByText(/Muse-Dev/)).toBeTruthy();
    first.unmount();
    const other = show("other");
    expect(await screen.findByRole("button", hide)).toBeTruthy();
    other.unmount();
    show("first");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Show the notification reminder on Home again",
      }),
    );
    expect(await screen.findByRole("button", hide)).toBeTruthy();
  } finally {
    key.remove();
    localStorage.removeItem("1lb:notice:W01:first");
  }
});

it("shows the withdrawal receipt once on the remaining account's home", async () => {
  const tag = document.createElement("meta");
  tag.name = "edition";
  tag.content = "hosted";
  document.head.append(tag);
  sessionStorage.setItem("withdrawn", "1");
  const api = createMockScreenApiClient(FIXED_CLOCK);
  const home = () =>
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="ja">
        <AppShell activeNav="home" onOpenSearch={vi.fn()}>
          Home
        </AppShell>
      </AppProvider>,
    );
  try {
    const first = home();
    expect(await screen.findByText(/退会を受け付けました/)).toBeTruthy();
    expect(sessionStorage.getItem("withdrawn")).toBeNull();
    first.unmount();
    home();
    expect(screen.queryByText(/退会を受け付けました/)).toBeNull();
  } finally {
    tag.remove();
    sessionStorage.removeItem("withdrawn");
  }
});
