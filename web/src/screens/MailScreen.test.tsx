import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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
  window.sessionStorage.clear();
  vi.useRealTimers();
});

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("MailScreen", () => {
  it("shows redesigned tabs, renders verified HTML with clickable sandbox and auto-loaded images, and opens agents", async () => {
    const navigate = vi.fn();
    const onOpenAgent = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <MailScreen onOpenAgent={onOpenAgent} />
      </AppProvider>,
    );

    expect(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    ).toBeDefined();

    // Inbox, Sent, Needs action (with live badge count), and All tabs exist.
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((el) => el.textContent)).toEqual([
      "Inbox",
      "Sent",
      "Needs action4",
      "All",
      "Trash",
    ]);

    // Select verified normal HTML mail: loads images cleanly with clickable sandbox & no warning banner.
    fireEvent.click(screen.getByText("[1LetterBox] Pull request #56 merged"));
    const frame = await screen.findByTitle("HTML mail body");
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-popups allow-popups-to-escape-sandbox",
    );
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("srcdoc")).not.toContain("<script");
    expect(frame.getAttribute("srcdoc")).toContain("<img");
    expect(screen.queryByText("External images are blocked.")).toBeNull();

    // Readable agent renders as a clickable pill that opens the agent detail popup.
    fireEvent.click(screen.getByRole("button", { name: "Muse-Main" }));
    expect(onOpenAgent).toHaveBeenCalledTimes(1);

    // Attachment renders as a direct download link pointing to download_path.
    const attachmentLink = screen.getByRole("link", {
      name: /diff-summary\.txt/,
    });
    expect(attachmentLink.getAttribute("href")).toMatch(
      /^\/api\/attachments\//,
    );
    expect(attachmentLink.getAttribute("download")).toBe("diff-summary.txt");
  });

  it("only links an unfamiliar domain after choosing a service and confirming in More actions", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const call = vi.spyOn(api, "call");
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <MailScreen />
      </AppProvider>,
    );

    const action = "Add sender domain to service";
    const more = () => screen.getByRole("button", { name: "More actions" });
    const open = () => {
      fireEvent.click(more());
      fireEvent.click(screen.getByRole("menuitem", { name: action }));
      return within(screen.getByRole("dialog", { name: action }));
    };
    fireEvent.click(await screen.findByText(/Your invoice is ready/));
    await screen.findByText("The sender could not be verified.");
    expect(screen.queryByText(action)).toBeNull();
    const popup = open();
    expect(popup.getByText(/new-billing.example/)).toBeDefined();
    expect(popup.getByText("The sender could not be verified.")).toBeDefined();
    expect(
      popup.getByRole("button", { name: "Add" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(popup.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const reopened = open();
    fireEvent.click(reopened.getByRole("combobox", { name: "Service name" }));
    fireEvent.click(screen.getByRole("option", { name: "Acme Shop" }));
    expect(call).not.toHaveBeenCalledWith(
      "add_service_domain",
      expect.anything(),
    );
    fireEvent.click(reopened.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(call).toHaveBeenCalledWith("add_service_domain", {
      mail_id: "m_0000000000000002",
      service_id: "svc_0000000000000002",
    });
    fireEvent.click(more());
    expect(screen.queryByRole("menuitem", { name: action })).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "Copy sender address" }),
    ).toBeDefined();
  });

  it("blocks external images quietly on unverified/risky HTML mail and lets the user opt in", async () => {
    const base = createMockScreenApiClient(FIXED_CLOCK);
    const riskyId = newId(MailId);
    const addrId = newId(AddressId);
    const riskyItem: ScreenMailItem = {
      mail_id: riskyId,
      direction: "received",
      address_id: addrId,
      to: "shop@agent.example.com",
      cc: [],
      from: "promo@untrusted.example",
      subject: "Unverified promo",
      received_at: "2026-12-03T10:00:00.000Z",
      delete_at: null,
      kind: "promo",
      status: "normal",
      outgoing_status: null,
      sender_agent: null,
      sender_verified: false,
      risk: ["misleading_link"],
      has_attachments: false,
      readable_agents: [],
      is_read: false,
      hidden_from_agents: false,
      has_pending_approval: false,
    };

    const api: ScreenApiClient = {
      call(op, input) {
        if (op === "list_all_mails") {
          const parsed = parseScreenResult(op, {
            status: "ok",
            message_id: "A23",
            data: { mails: [riskyItem], next_cursor: null },
          });
          if (parsed === null) throw new Error("invalid mock list");
          return Promise.resolve({ kind: "result", result: parsed });
        }
        if (op === "read_any_mail") {
          const allowImages =
            typeof input === "object" &&
            input !== null &&
            "allow_external_images" in input &&
            input.allow_external_images === true;
          const parsed = parseScreenResult(op, {
            status: "ok",
            message_id: "A23",
            data: {
              mail_id: riskyId,
              direction: "received",
              address_id: addrId,
              to: "shop@agent.example.com",
              cc: [],
              from: "promo@untrusted.example",
              sender_domain: "untrusted.example",
              subject: "Unverified promo",
              received_at: "2026-12-03T10:00:00.000Z",
              delete_at: null,
              kind: "promo",
              status: "normal",
              outgoing_status: null,
              sender_agent: null,
              sender_verified: false,
              risk: ["misleading_link"],
              readable_agents: [],
              text: "Visit https://untrusted.example/deal",
              sanitized_html: allowImages
                ? '<!doctype html><html><body><img src="https://cdn.example/ad.png" alt="Ad"></body></html>'
                : "<!doctype html><html><body><span>[Ad]</span></body></html>",
              has_blocked_images: !allowImages,
              attachments: [],
              candidate_services: [],
              is_read: true,
              hidden_from_agents: false,
              pending_approval: null,
            },
          });
          if (parsed === null) throw new Error("invalid mock detail");
          return Promise.resolve({ kind: "result", result: parsed });
        }
        return base.call(op, input);
      },
    };

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <MailScreen />
      </AppProvider>,
    );

    fireEvent.click(await screen.findByText("Unverified promo"));
    const blockedFrame = await screen.findByTitle("HTML mail body");
    expect(blockedFrame.getAttribute("srcdoc")).not.toContain("<img");
    expect(screen.getByText("External images are blocked.")).toBeDefined();
    expect(screen.getByText("The sender could not be verified.")).toBeDefined();

    // Unverified sender notice can be dismissed via its close button.
    const closeButtons = screen.getAllByRole("button", { name: "Close" });
    expect(closeButtons).toHaveLength(2);
    const unverifiedClose = closeButtons[0];
    if (unverifiedClose === undefined) throw new Error("expected close button");
    fireEvent.click(unverifiedClose);
    expect(screen.queryByText("The sender could not be verified.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show images" }));
    expect(
      await screen
        .findByTitle("HTML mail body")
        .then((el) => el.getAttribute("srcdoc")),
    ).toContain("<img");
  });

  it.each(["E10", "E13"] as const)(
    "blocks inline send approval but allows rejection (%s)",
    async (code) => {
      const api = createMockScreenApiClient(FIXED_CLOCK);
      const original = api.call.bind(api);
      vi.spyOn(api, "call").mockImplementation(async (op, input) => {
        const response = await original(op, input);
        if (
          op === "read_any_mail" &&
          response.kind === "result" &&
          response.result.data &&
          "pending_approval" in response.result.data &&
          response.result.data.pending_approval
        ) {
          const approval = response.result.data.pending_approval;
          approval.send_blocked = code;
          if (code === "E10") approval.send_usage = { used: 100, limit: 100 };
        }
        return response;
      });
      render(
        <AppProvider api={api} navigate={vi.fn()} locale="en">
          <MailScreen initialTab="action" />
        </AppProvider>,
      );
      fireEvent.click(
        await screen.findByText("Schedule confirmation for Friday"),
      );
      expect(
        (
          await screen.findByRole("button", { name: "Approve & send" })
        ).hasAttribute("disabled"),
      ).toBe(true);
      expect(
        screen.getByRole("button", { name: "Reject" }).hasAttribute("disabled"),
      ).toBe(false);
      if (code === "E10") expect(screen.getByText(/100 \/ 100/)).toBeDefined();
    },
  );

  it("supports inline send approval, undoable mail delete, and hide-from-agents toggle", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <MailScreen initialTab="action" />
      </AppProvider>,
    );

    // Needs action tab shows waiting outgoing mail with inline Approve & send bar.
    fireEvent.click(
      await screen.findByText("Schedule confirmation for Friday"),
    );
    expect(
      await screen.findByText("Muse-Main is waiting for send approval"),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(await screen.findByText("Sent.")).toBeDefined();

    // Switch to Inbox, open a mail, toggle hide from agents, and delete with Undo.
    fireEvent.click(screen.getByRole("tab", { name: "Inbox" }));
    fireEvent.click(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Hide from agents" }),
    );
    expect(
      await screen.findByRole("button", { name: "Allow agents to view" }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Delete mail" }));
    expect(await screen.findByText("Mail deleted")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    ).toBeDefined();
  });

  it("lists deleted mails in Trash and puts one back", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <MailScreen />
      </AppProvider>,
    );

    fireEvent.click(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete mail" }));
    expect(await screen.findByText("Mail deleted")).toBeDefined();

    fireEvent.click(screen.getByRole("tab", { name: "Trash" }));
    fireEvent.click(
      await screen.findByText("[1LetterBox] Pull request #56 merged"),
    );
    // In Trash the mail offers Undo instead of Delete.
    expect(screen.queryByRole("button", { name: "Delete mail" })).toBeNull();
    const article = await screen.findByRole("article");
    fireEvent.click(within(article).getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Restored")).toBeDefined();
    await waitFor(() =>
      expect(
        screen.queryByText("[1LetterBox] Pull request #56 merged"),
      ).toBeNull(),
    );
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
      is_read: true,
      hidden_from_agents: false,
      has_pending_approval: false,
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

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      await Promise.resolve();
    });
    expect(screen.getByText("Second page mail")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(listCalls).toHaveLength(2);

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

    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Discarded")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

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
    expect(await screen.findByText(/CC: team@example\.com/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Muse-Main" })).toBeDefined();
    const attLink = screen.getByRole("link", { name: /release-notes\.txt/ });
    expect(attLink.getAttribute("href")).toMatch(/^\/api\/attachments\/oa_/);
    expect(attLink.getAttribute("download")).toBe("release-notes.txt");
  });
});
