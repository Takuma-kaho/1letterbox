import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScreenApiClient } from "../lib/api";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { AgentDetailPopup } from "./AgentDetailPopup";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };
const AGENT = "agt_0000000000000001";
const PERSONAL = "someone@personal.example";

/** The mock API with one connected personal address, recording each call. */
async function apiWithPersonal() {
  const mock = createMockScreenApiClient(FIXED_CLOCK);
  await mock.call("connect_mail", { address: PERSONAL, mail_service: "gmail" });
  const calls: string[] = [];
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push(operation);
      return mock.call(operation, input);
    },
  };
  return { api, calls };
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
}

describe("Connected account sending in AgentDetailPopup", () => {
  it("asks C11 before allowing, then C12 before adding an auto-approved recipient, and stops immediately when turned off", async () => {
    const { api, calls } = await apiWithPersonal();
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup agentId={AGENT} onClose={vi.fn()} />
      </AppProvider>,
    );

    // Select the connected account in the left sidebar.
    const sidebar = await screen.findByRole("navigation");
    const connectedBtn = await within(sidebar).findByRole("button", {
      name: /Gmail/,
    });
    await click(connectedBtn);

    // Turning on sending prompts C11 first.
    await click(await screen.findByRole("switch", { name: "Allow sending" }));
    expect(
      screen.getByText(
        /send email from the connected account \(someone@personal\.example\)/,
      ),
    ).toBeDefined();
    await click(screen.getByRole("button", { name: "Allow" }));
    expect(calls).toContain("allow_personal_sender");
    expect(
      await screen.findByText("None yet (every send requires approval)"),
    ).toBeDefined();

    // Adding an auto-approved recipient prompts C12 first.
    const sendingSection = screen
      .getByRole("heading", { name: "Sending from this account" })
      .closest("section");
    if (sendingSection === null) throw new Error("expected sending section");
    await click(within(sendingSection).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Recipient (email or @domain)"), {
      target: { value: "@friend.example" },
    });
    await click(within(sendingSection).getByRole("button", { name: "Add" }));
    expect(
      screen.getByText(/to this recipient from someone@personal\.example/),
    ).toBeDefined();
    const confirmDialog = screen.getByRole("dialog", {
      name: "Add auto-approved recipient",
    });
    await click(within(confirmDialog).getByRole("button", { name: "Add" }));
    expect(calls).toContain("add_personal_send_rule");
    expect(await screen.findByText("@friend.example")).toBeDefined();

    // Turning it off stops it at once, with no confirmation dialog.
    await click(screen.getByRole("switch", { name: "Allow sending" }));
    expect(calls.filter((c) => c === "change_agent_permission")).toHaveLength(
      1,
    );
    expect(screen.queryByText("@friend.example")).toBeNull();
  });
});
