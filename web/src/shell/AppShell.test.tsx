import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScreenApiClient } from "../lib/api";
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
});
