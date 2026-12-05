import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddressId, MailId, newId } from "../../../src/shared/ids";
import type { ScreenMailItem } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { MailScreen } from "./MailScreen";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("MailScreen", () => {
  it("shows stage 6 tabs including Sent, sandboxed HTML iframe, and image opt-in", async () => {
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

    // Inbox, Sent, All, and conditional Quarantine tab exist.
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((el) => el.textContent)).toEqual([
      "Inbox",
      "Sent",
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

    // Attachment renders as a direct download link pointing to download_path.
    const attachmentLink = screen.getByRole("link", {
      name: /diff-summary\.txt/,
    });
    expect(attachmentLink.getAttribute("href")).toMatch(
      /^\/api\/attachments\//,
    );
    expect(attachmentLink.getAttribute("download")).toBe("diff-summary.txt");
  });

  it("tells the user when a mail cannot be opened instead of showing an empty pane", async () => {
    const base = createMockScreenApiClient(FIXED_CLOCK);
    const api: ScreenApiClient = {
      call: (operation, input) =>
        operation === "read_any_mail"
          ? Promise.resolve({ kind: "network_error", message_id: "E02" })
          : base.call(operation, input),
    };

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <MailScreen />
      </AppProvider>,
    );

    fireEvent.click(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    );
    expect(
      await screen.findByText("Cannot connect. Wait a moment, then try again."),
    ).toBeDefined();
  });

  it("debounces search by 500ms and loads additional pages with next_cursor", async () => {
    vi.useFakeTimers();
    const base = createMockScreenApiClient(FIXED_CLOCK);
    const addrId = newId(AddressId);
    const page1: ScreenMailItem = {
      mail_id: newId(MailId),
      direction: "received",
      address_id: addrId,
      to: "a@agent.example.com",
      cc: [],
      from: "first@example.com",
      subject: "First page mail",
      received_at: "2026-12-03T10:00:00.000Z",
      delete_at: null,
      kind: "notice",
      status: "normal",
      outgoing_status: null,
      sender_agent: null,
      sender_verified: true,
      risk: [],
      has_attachments: false,
      readable_agents: [],
    };
    const page2: ScreenMailItem = {
      ...page1,
      mail_id: newId(MailId),
      from: "second@example.com",
      subject: "Second page mail",
      received_at: "2026-12-03T09:00:00.000Z",
    };

    const listCalls: unknown[] = [];
    const api: ScreenApiClient = {
      call(op, input) {
        if (op === "list_all_mails") {
          listCalls.push(input);
          const cursor =
            typeof input === "object" && input !== null && "cursor" in input
              ? input.cursor
              : undefined;
          const raw =
            cursor === "cursor-page-2"
              ? {
                  status: "ok",
                  message_id: "A23",
                  data: { mails: [page2], next_cursor: null },
                }
              : {
                  status: "ok",
                  message_id: "A23",
                  data: { mails: [page1], next_cursor: "cursor-page-2" },
                };
          const parsed = parseScreenResult(op, raw);
          if (parsed === null) throw new Error("invalid mock page");
          return Promise.resolve({ kind: "result", result: parsed });
        }
        return base.call(op, input);
      },
    };

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en" pollIntervalMs={0}>
        <MailScreen />
      </AppProvider>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("First page mail")).toBeDefined();
    expect(listCalls).toHaveLength(1);

    // Click Load more -> sends cursor and appends second page.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      await Promise.resolve();
    });
    expect(screen.getByText("Second page mail")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(listCalls).toHaveLength(2);

    // Typing in search debounces for 500ms before calling list_all_mails.
    const search = screen.getByLabelText("Search sender or subject");
    fireEvent.change(search, { target: { value: "inv" } });
    fireEvent.change(search, { target: { value: "invoice" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(listCalls).toHaveLength(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(listCalls).toHaveLength(3);
    expect(listCalls[2]).toMatchObject({ query: "invoice" });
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

  it("displays outgoing mail details, status tags, and oa_ attachment downloads on Sent tab", async () => {
    const navigate = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <MailScreen initialTab="sent" />
      </AppProvider>,
    );

    const row = await screen.findByText("Re: Weekly release checklist");
    fireEvent.click(row);
    expect(await screen.findByText("CC: team@example.com")).toBeDefined();
    expect(screen.getByText(/Sent by: Muse-Main/)).toBeDefined();
    const attLink = screen.getByRole("link", { name: /release-notes\.txt/ });
    expect(attLink.getAttribute("href")).toMatch(/^\/api\/attachments\/oa_/);
    expect(attLink.getAttribute("download")).toBe("release-notes.txt");
  });
});
