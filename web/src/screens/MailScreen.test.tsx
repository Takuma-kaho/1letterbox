import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { MailScreen } from "./MailScreen";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("MailScreen", () => {
  it("shows stage 5 tabs only (no Sent tab), sandboxed HTML iframe, and image opt-in", async () => {
    const navigate = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <MailScreen />
      </AppProvider>,
    );

    expect(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    ).toBeDefined();

    // Only Inbox, All, and conditional Quarantine tab exist (no Sent tab).
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((el) => el.textContent)).toEqual([
      "Inbox",
      "All",
      "Quarantine1",
    ]);

    // Select HTML mail and check empty sandbox iframe + blocked external image banner.
    fireEvent.click(screen.getByText("[1LetterBox] Pull request #56 merged"));
    const frame = await screen.findByTitle("HTML mail body");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("srcdoc")).not.toContain("<script");
    expect(frame.getAttribute("srcdoc")).not.toContain("<img");
    expect(screen.getByText("External images are blocked.")).toBeDefined();

    // Opting in reloads the iframe with external images enabled.
    fireEvent.click(screen.getByRole("button", { name: "Show images" }));
    expect(
      await screen
        .findByTitle("HTML mail body")
        .then((el) => el.getAttribute("srcdoc")),
    ).toContain("<img");
  });

  it("supports quarantine discard with I12 Undo and release with C08 confirm", async () => {
    const navigate = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <MailScreen initialTab="quarantine" />
      </AppProvider>,
    );

    const row = await screen.findByText("Deploy quota alert on staging");
    fireEvent.click(row);

    // Discard without confirm popup -> I12 toast with Undo restores the mail.
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Discarded")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    // Re-select restored mail and release behind C08 confirm popup.
    fireEvent.click(await screen.findByText("Deploy quota alert on staging"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Release to agent" }),
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(await screen.findByText("Saved")).toBeDefined();
  });
});
