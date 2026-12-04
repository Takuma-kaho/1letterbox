import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { AgentDetailPopup } from "./AgentDetailPopup";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("AgentDetailPopup", () => {
  it("loads stage 5 tabs only, renames the agent, and gates auth_mails behind C09", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <AgentDetailPopup agentId="agt_0000000000000001" onClose={onClose} />
      </AppProvider>,
    );

    expect(
      await screen.findByText("github-a8f2@agent.example.com"),
    ).toBeDefined();

    // Only the 4 stage 5 tabs exist (no stage 6 Send or stage 8 Activity tabs).
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((el) => el.textContent)).toEqual([
      "Addresses",
      "Read scope",
      "Auth codes",
      "Other",
    ]);

    // Rename agent inline.
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Muse-Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Muse-Renamed")).toBeDefined();

    // Switch to Read scope tab and add a view rule.
    fireEvent.click(screen.getByRole("tab", { name: "Read scope" }));
    expect(navigate).toHaveBeenCalledWith(
      "/agents/agt_0000000000000001?tab=view_rules",
    );

    fireEvent.change(screen.getByLabelText("Sender"), {
      target: { value: "alerts@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("alerts@example.com")).toBeDefined();

    // Enabling auth_mails opens C09 confirmation before persisting.
    fireEvent.click(
      screen.getByRole("switch", { name: "Show verification mails" }),
    );
    expect(screen.getByRole("button", { name: "Show" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(
      (
        await screen.findByRole("switch", {
          name: "Show verification mails",
        })
      ).getAttribute("aria-checked"),
    ).toBe("true");

    // Check Auth codes and Other tabs render stage 5 controls.
    fireEvent.click(screen.getByRole("tab", { name: "Auth codes" }));
    expect(screen.getByLabelText("GitHub")).toBeDefined();

    fireEvent.click(screen.getByRole("tab", { name: "Other" }));
    expect(screen.getByLabelText("Link handling")).toBeDefined();
  });
});
