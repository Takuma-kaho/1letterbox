import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { ApprovalPopup } from "./ApprovalPopup";
import { RegisterAgentPopup } from "./RegisterAgentPopup";
import { SearchPopup } from "./SearchPopup";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("Home popups", () => {
  it("approves a waiting request in ApprovalPopup", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <ApprovalPopup
          approvalId="req_0000000000000001"
          onClose={onClose}
          clock={FIXED_CLOCK}
        />
      </AppProvider>,
    );

    expect(await screen.findByText("Service: GitHub")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("status")).toBeDefined();
  });

  it("opens first waiting request for /approvals and handles reject status", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <ApprovalPopup approvalId="" onClose={onClose} clock={FIXED_CLOCK} />
      </AppProvider>,
    );

    expect(await screen.findByText("Service: GitHub")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const toast = await screen.findByRole("status");
    expect(toast.textContent).toContain("Rejected");
  });

  it("renders full outgoing mail preview for kind=send approvals", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <ApprovalPopup
          approvalId="req_0000000000000003"
          onClose={onClose}
          clock={FIXED_CLOCK}
        />
      </AppProvider>,
    );

    expect(
      await screen.findByText("From: github-a8f2@agent.example.com"),
    ).toBeDefined();
    expect(screen.getByText("To: partner@outside.example")).toBeDefined();
    expect(screen.getByText("CC: ops@example.com")).toBeDefined();
    expect(
      screen.getByText("Subject: Schedule confirmation for Friday"),
    ).toBeDefined();
    expect(
      screen.getByText(/Confirming our Friday 14:00 JST sync/),
    ).toBeDefined();
    expect(screen.getByText("Attachments: agenda.pdf (42.0 KB)")).toBeDefined();
  });

  it("shows OAuth guidance without calling API and issues a key once on key tab", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const spy = vi.spyOn(api, "call");

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <RegisterAgentPopup open onClose={vi.fn()} />
      </AppProvider>,
    );

    expect(screen.getByLabelText("MCP URL")).toBeDefined();
    fireEvent.click(screen.getByRole("tab", { name: "Connect with key" }));
    fireEvent.change(screen.getByLabelText("Agent name"), {
      target: { value: "Key-Bot" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Issue key" }));

    expect(await screen.findByLabelText("Connection key")).toBeDefined();
    expect(spy).toHaveBeenCalledWith("register_agent", { name: "Key-Bot" });
  });

  it("filters addresses in SearchPopup and navigates to mail", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <SearchPopup open onClose={onClose} />
      </AppProvider>,
    );

    expect(await screen.findByText("Acme Shop")).toBeDefined();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "CloudHost" },
    });
    expect(screen.queryByText("Acme Shop")).toBeNull();
    expect(screen.getByText("CloudHost")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Mail" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/mail?address=adr_0000000000000003");
  });
});
