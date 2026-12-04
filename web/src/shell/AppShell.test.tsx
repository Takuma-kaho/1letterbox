import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { parseRoute } from "../lib/router";
import { AppProvider } from "./AppContext";
import { AppShell } from "./AppShell";

afterEach(cleanup);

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
});
