import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentId } from "../../../src/shared/ids";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { ApprovalPopup } from "./ApprovalPopup";
import { RegisterAgentPopup } from "./RegisterAgentPopup";
import { SearchPopup } from "./SearchPopup";
import { SettingsPopup } from "./SettingsPopup";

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

    expect(await screen.findByText("GitHub")).toBeDefined();
    expect(screen.getByText("Sender verified")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("status")).toBeDefined();
  });

  it("opens first waiting request for /approvals, switches via 2-pane list, and handles reject status", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <ApprovalPopup approvalId="" onClose={onClose} clock={FIXED_CLOCK} />
      </AppProvider>,
    );

    expect(await screen.findByText("GitHub")).toBeDefined();
    // Clicking another item in the 2-pane list switches selection via route.
    fireEvent.click(
      screen.getByRole("button", { name: /Schedule confirmation for Friday/ }),
    );
    expect(navigate).toHaveBeenCalledWith("/approvals/req_0000000000000003");
    navigate.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const toast = await screen.findByRole("status");
    expect(toast.textContent).toContain("Rejected");
  });

  it("renders full outgoing mail draft preview for kind=send approvals", async () => {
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
      await screen.findByText("Schedule confirmation for Friday"),
    ).toBeDefined();
    expect(
      screen.getAllByText("github-a8f2@agent.example.com").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Requested 3 hr ago")).toBeDefined();
    expect(screen.getByText("Time left: 21:00:00")).toBeDefined();
    expect(
      screen.getAllByText("partner@outside.example").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("ops@example.com")).toBeDefined();
    expect(
      screen.getByText(/Confirming our Friday 14:00 JST sync/),
    ).toBeDefined();
    expect(screen.getByText("agenda.pdf (42.0 KB)")).toBeDefined();
    const allowToggle = screen.getByRole("switch", {
      name: "Auto-approve future emails to this recipient",
    });
    expect(allowToggle.getAttribute("aria-checked")).toBe("false");

    const spy = vi.spyOn(api, "call");
    fireEvent.click(allowToggle);
    expect(allowToggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    const toast = await screen.findByRole("status");
    expect(toast.textContent).toContain("Sent.");
    expect(spy).toHaveBeenCalledWith("approve", {
      approval_id: "req_0000000000000003",
      allow_recipients: true,
    });
  });

  it("disables send approval but keeps rejection available at the monthly limit", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const originalCall = api.call.bind(api);
    vi.spyOn(api, "call").mockImplementation(async (op, input) => {
      const outcome = await originalCall(op, input);
      if (
        op === "list_approvals" &&
        outcome.kind === "result" &&
        outcome.result.data !== undefined &&
        "approvals" in outcome.result.data
      ) {
        return {
          kind: "result",
          result: {
            ...outcome.result,
            data: {
              ...outcome.result.data,
              approvals: outcome.result.data.approvals.map((a) =>
                a.kind === "send" ? { ...a, send_blocked: "E10" as const } : a,
              ),
            },
          },
        };
      }
      return outcome;
    });

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <ApprovalPopup
          approvalId="req_0000000000000003"
          onClose={vi.fn()}
          clock={FIXED_CLOCK}
        />
      </AppProvider>,
    );

    const button = await screen.findByRole("button", {
      name: "Approve & send",
    });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Reject" }).hasAttribute("disabled"),
    ).toBe(false);
  });
  it("hides the auto-allow toggle and shows connected account notice for connected-account sends", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const originalCall = api.call.bind(api);
    vi.spyOn(api, "call").mockImplementation(async (op, input) => {
      const outcome = await originalCall(op, input);
      if (
        op === "list_approvals" &&
        outcome.kind === "result" &&
        outcome.result.data !== undefined &&
        "approvals" in outcome.result.data
      ) {
        return {
          kind: "result",
          result: {
            ...outcome.result,
            data: {
              ...outcome.result.data,
              approvals: outcome.result.data.approvals.map((a) =>
                a.kind === "send" ? { ...a, from_personal: true } : a,
              ),
            },
          },
        };
      }
      return outcome;
    });

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <ApprovalPopup
          approvalId="req_0000000000000003"
          onClose={vi.fn()}
          clock={FIXED_CLOCK}
        />
      </AppProvider>,
    );

    expect(
      await screen.findByText(
        "This mail will be sent from your personal address (github-a8f2@agent.example.com), in your name.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("asks the user to choose the agent for a transfer and sends the choice", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const originalCall = api.call.bind(api);
    const approveInputs: unknown[] = [];
    vi.spyOn(api, "call").mockImplementation(async (op, input) => {
      if (op === "approve") approveInputs.push(input);
      const outcome = await originalCall(op, input);
      if (
        op === "list_approvals" &&
        outcome.kind === "result" &&
        outcome.result.data !== undefined &&
        "approvals" in outcome.result.data
      ) {
        const first = outcome.result.data.approvals[0];
        if (first === undefined) return outcome;
        return {
          kind: "result",
          result: {
            ...outcome.result,
            data: {
              ...outcome.result.data,
              approvals: [
                {
                  ...first,
                  kind: "operation",
                  operation: "transfer_address",
                  service: null,
                  sender_verified: null,
                  details: [{ name: "to_agent_name", value: "Writer" }],
                  agent_choices: [
                    {
                      agent_id: AgentId.parse("agt_0000000000000002"),
                      name: "Muse",
                      avatar: null,
                      suspended: false,
                      suggested: false,
                    },
                    {
                      agent_id: AgentId.parse("agt_0000000000000003"),
                      name: "Old bot",
                      avatar: null,
                      suspended: true,
                      suggested: false,
                    },
                  ],
                },
              ],
            },
          },
        };
      }
      return outcome;
    });

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <ApprovalPopup
          approvalId="req_0000000000000001"
          onClose={vi.fn()}
          clock={FIXED_CLOCK}
        />
      </AppProvider>,
    );

    expect(await screen.findByText("Choose an agent")).toBeDefined();
    expect(screen.getByText("The agent asked for: Writer")).toBeDefined();
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve.hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("combobox", { name: "Transfer to" }));
    expect(
      screen.getByRole("option", { name: "Old bot（paused）" }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("option", { name: "Muse" }));
    expect(approve.hasAttribute("disabled")).toBe(false);
    fireEvent.click(approve);
    expect(await screen.findByRole("status")).toBeDefined();
    expect(approveInputs).toEqual([
      {
        approval_id: "req_0000000000000001",
        to_agent_id: "agt_0000000000000002",
      },
    ]);
  });

  it("shows the files of a mail and can give the sender's files from now on", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const originalCall = api.call.bind(api);
    const approveInputs: unknown[] = [];
    vi.spyOn(api, "call").mockImplementation(async (op, input) => {
      if (op === "approve") approveInputs.push(input);
      const outcome = await originalCall(op, input);
      if (
        op === "list_approvals" &&
        outcome.kind === "result" &&
        outcome.result.data !== undefined &&
        "approvals" in outcome.result.data
      ) {
        const first = outcome.result.data.approvals[0];
        if (first === undefined) return outcome;
        return {
          kind: "result",
          result: {
            ...outcome.result,
            data: {
              ...outcome.result.data,
              approvals: [
                {
                  ...first,
                  kind: "attachment",
                  operation: null,
                  service: null,
                  sender_verified: true,
                  allowable_sender: "boss@example.com",
                  details: [
                    { name: "from", value: "boss@example.com" },
                    { name: "subject", value: "November invoice" },
                    { name: "attachments", value: "invoice.pdf (182000 B)" },
                  ],
                },
              ],
            },
          },
        };
      }
      return outcome;
    });

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <ApprovalPopup
          approvalId="req_0000000000000001"
          onClose={vi.fn()}
          clock={FIXED_CLOCK}
        />
      </AppProvider>,
    );

    expect(await screen.findByText("Give attachments")).toBeDefined();
    expect(screen.getByText("November invoice")).toBeDefined();
    expect(screen.getByText("invoice.pdf (182000 B)")).toBeDefined();
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Give files from this sender from now on",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("status")).toBeDefined();
    expect(approveInputs).toEqual([
      { approval_id: "req_0000000000000001", allow_sender: true },
    ]);
  });

  it("shows E06 and removes the decided item when approved sending fails", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const originalCall = api.call.bind(api);
    vi.spyOn(api, "call").mockImplementation((op, input) => {
      if (op === "approve") {
        return Promise.resolve({
          kind: "result",
          result: { status: "send_failed", message_id: "E06" },
        });
      }
      return originalCall(op, input);
    });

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
      await screen.findByText("Schedule confirmation for Friday"),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(
      await screen.findByText("Approved, but the mail could not be sent."),
    ).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows provider-specific OAuth instructions and issues a key on demand", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const spy = vi.spyOn(api, "call");

    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <RegisterAgentPopup open onClose={vi.fn()} />
      </AppProvider>,
    );

    for (const [provider, command] of [
      ["Codex", "codex mcp add 1letterbox --url "],
      ["Claude Code", "claude mcp add --transport http 1letterbox "],
      ["Muse", ""],
      ["Other", ""],
    ] as const) {
      fireEvent.click(screen.getByText(provider));
      expect(screen.getByLabelText("MCP endpoint URL").textContent).toBe(
        command + window.location.origin + "/mcp",
      );
      fireEvent.click(screen.getByRole("button", { name: "Prev" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "API key" }));
    fireEvent.change(screen.getByLabelText("Agent name"), {
      target: { value: "Key-Bot" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Issue key" }));

    expect(await screen.findByLabelText("API key")).toBeDefined();
    expect(spy).toHaveBeenCalledWith("register_agent", { name: "Key-Bot" });
  });

  it("filters command palette results in SearchPopup, supports bottom filter tabs, and navigates", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const onOpenRegister = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <SearchPopup open onClose={onClose} onOpenRegister={onOpenRegister} />
      </AppProvider>,
    );

    expect(await screen.findByText("Acme Shop")).toBeDefined();
    // Bottom sliding filter bar switches between Agents, Addresses, Mail, Actions.
    const actions = screen.getByRole("radio", { name: "Actions" });
    fireEvent.click(actions);
    expect(actions.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Acme Shop")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Register agent/ }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenRegister).toHaveBeenCalledTimes(1);

    // Switch back to All and filter by address/service name.
    onClose.mockClear();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "CloudHost" },
    });
    expect(screen.queryByText("Acme Shop")).toBeNull();
    expect(screen.getByText("CloudHost")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Mail" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/mail?address=adr_0000000000000003");
  });

  it("renders SettingsPopup as a 2-pane modal with unified Select dropdowns and section navigation", () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <SettingsPopup open tab="general" onClose={onClose} />
      </AppProvider>,
    );

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Language" })).toBeDefined();
    expect(
      screen.getByRole("combobox", { name: "Keep mail for" }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Activity" }));
    expect(navigate).toHaveBeenCalledWith("/settings?tab=activity");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
