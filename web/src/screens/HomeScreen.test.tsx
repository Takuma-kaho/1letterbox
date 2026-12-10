import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { HomeScreen } from "./HomeScreen";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("HomeScreen", () => {
  it("lists waiting approvals, quarantine link, and floating agent cards with resume flow", async () => {
    const navigate = vi.fn();
    const onOpenRegister = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <HomeScreen onOpenRegister={onOpenRegister} clock={FIXED_CLOCK} />
      </AppProvider>,
    );

    expect(await screen.findByText("Muse-Dev")).toBeDefined();
    expect(screen.getByText("1 quarantined mail(s)")).toBeDefined();

    // Recent approval list shows rich headlines, Review for unverified code, and Approve/Reject inline.
    expect(screen.getByText("GitHub verification code")).toBeDefined();
    expect(screen.getByRole("button", { name: "Review" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(navigate).toHaveBeenCalledWith("/approvals/req_0000000000000002");
    navigate.mockClear();

    // Primary address and latest activity are visible on active cards.
    expect(screen.getByText("shop-9c1d@agent.example.com")).toBeDefined();
    expect(screen.getByText("Requested a code")).toBeDefined();

    // Only the suspended card renders a Resume button.
    const resumeButtons = screen.getAllByRole("button", { name: "Resume" });
    expect(resumeButtons).toHaveLength(1);

    // Opening the "+1" address popover lists all addresses without navigating.
    const moreButtons = screen.getAllByRole("button", {
      name: "Show 1 more addresses",
    });
    expect(moreButtons.length).toBeGreaterThan(0);
    if (moreButtons[0] !== undefined) fireEvent.click(moreButtons[0]);
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText("github-a8f2@agent.example.com")).toBeDefined();
    expect(navigate).not.toHaveBeenCalled();
    const closeBtn = screen.getAllByRole("button", { name: "Close" })[0];
    expect(closeBtn).toBeDefined();
    if (closeBtn !== undefined) fireEvent.click(closeBtn);

    // Clicking the card navigates to the agent detail popup.
    fireEvent.click(screen.getByRole("button", { name: "Muse-Main" }));
    expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^\/agents\//));
    navigate.mockClear();

    // Resume popup shows reason + history link for anomaly suspension.
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(
      screen.getByText("Auto-suspended due to an unusual burst of activity"),
    ).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "View recent history" }),
    );
    expect(navigate).toHaveBeenCalledWith(
      expect.stringMatching(/^\/settings\?tab=activity&agent=/),
    );

    // Confirming Resume calls resume_agent and shows status toast.
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    const confirmBtn = screen.getAllByRole("button", { name: "Resume" })[1];
    expect(confirmBtn).toBeDefined();
    if (confirmBtn !== undefined) fireEvent.click(confirmBtn);

    expect(await screen.findByRole("status")).toBeDefined();
  });

  it("takes a revoked agent off the list with one press", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <HomeScreen onOpenRegister={vi.fn()} clock={FIXED_CLOCK} />
      </AppProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Revoked (1)" }));
    expect(screen.getByText("Old-Bot")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Remove from list" }));
    await waitFor(() => expect(screen.queryByText("Old-Bot")).toBeNull());
    expect(screen.queryByRole("button", { name: /Revoked/ })).toBeNull();
  });

  it("caps Home approvals at 3 rows with a single overflow footer and supports inline reject/approve", async () => {
    const navigate = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const originalCall = api.call.bind(api);
    vi.spyOn(api, "call").mockImplementation(async (op, input) => {
      const outcome = await originalCall(op, input);
      if (
        op === "get_home_summary" &&
        outcome.kind === "result" &&
        outcome.result.data !== undefined &&
        "pending_approval_count" in outcome.result.data
      ) {
        return {
          kind: "result",
          result: {
            ...outcome.result,
            data: {
              ...outcome.result.data,
              pending_approval_count: 5,
            },
          },
        };
      }
      return outcome;
    });

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <HomeScreen onOpenRegister={vi.fn()} clock={FIXED_CLOCK} />
      </AppProvider>,
    );

    const footerBtn = await screen.findByRole("button", {
      name: "View 2 more approval requests",
    });
    fireEvent.click(footerBtn);
    expect(navigate).toHaveBeenCalledWith("/approvals");

    const approveBtns = screen.getAllByRole("button", { name: "Approve" });
    expect(approveBtns.length).toBeGreaterThan(0);
    if (approveBtns[0] !== undefined) fireEvent.click(approveBtns[0]);
    expect(await screen.findByRole("status")).toBeDefined();
  });
});
