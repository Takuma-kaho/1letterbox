import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { HomeScreen } from "./HomeScreen";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("HomeScreen", () => {
  it("lists waiting approvals, quarantine link, and responsive agent cards with C10 resume", async () => {
    const navigate = vi.fn();
    const onOpenRegister = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <HomeScreen onOpenRegister={onOpenRegister} />
      </AppProvider>,
    );

    expect(await screen.findByText("Muse-Dev")).toBeDefined();
    expect(screen.getByText("1 quarantined mail(s)")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    const confirmBtn = screen.getAllByRole("button", { name: "Resume" })[1];
    expect(confirmBtn).toBeDefined();
    if (confirmBtn !== undefined) fireEvent.click(confirmBtn);

    expect(await screen.findByRole("status")).toBeDefined();
  });
});
